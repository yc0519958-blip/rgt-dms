importScripts('selection-autorun.js')
importScripts('amazon-markets.js')

const DEFAULTS = {
  apiBase: 'http://localhost:8080'
}

const VARIANT_TAB_TIMEOUT_MS = 25000
const VARIANT_SCRAPE_GAP_MS = 400
const ENRICH_GAP_BASE_MS = 1500
const ENRICH_GAP_JITTER_MS = 1500
const MAX_ENRICH_ASINS = 40
const OFFER_TAB_TIMEOUT_MS = 25000
const OFFER_SCRAPE_GAP_BASE_MS = 4000
const OFFER_SCRAPE_GAP_JITTER_MS = 2000
const IMAGE_SEARCH_TAB_TIMEOUT_MS = 45000
const IMAGE_SEARCH_URL = 'https://s.1688.com/youyuan/index.htm?tab=imageSearch'
const IMAGE_SEARCH_ALARM = 'rgt-image-search-poll'
const IMAGE_SEARCH_POLL_MS = 2500
const IMAGE_SEARCH_MIN_GAP_MS = 3500
const SESSION_WARM_URL = 'https://www.1688.com/'
const AMAZON_BATCH_STORAGE_KEY = 'rgtAmazonSearchBatch'
const AMAZON_BATCH_ALARM = 'rgt-amazon-keyword-batch'
const AMAZON_BATCH_MAX_KEYWORDS = 100
/** Default concurrency — keep low to reduce Amazon bot checks. */
const AMAZON_BATCH_MAX_TABS = 3
/** After a human check, only one Amazon search tab until the batch ends. */
const AMAZON_BATCH_SERIAL_TABS = 1
const AMAZON_BATCH_LOAD_MS = 60000
const AMAZON_BATCH_PAGE_MS = 180000
const AMAZON_BATCH_ENRICH_MS = 25 * 60 * 1000
/** Cool-down after verification before opening/dispatching more work. */
const AMAZON_BATCH_POST_VERIFY_GAP_MS = 8000
/** Extra gap between keywords while forceSerial is on. */
const AMAZON_BATCH_KEYWORD_GAP_MS = 5000
const AMAZON_KEYWORD_JOB_POLL_MS = 3000
const AMAZON_VERIFY_NOTIFICATION_ID = 'rgt-amazon-manual-verification'

function amazonBatchMaxOpenTabs(batch) {
  return batch?.forceSerial ? AMAZON_BATCH_SERIAL_TABS : AMAZON_BATCH_MAX_TABS
}

function amazonBatchShouldDeferDispatch(batch, now = Date.now()) {
  return !!(batch?.nextDispatchAt && now < Number(batch.nextDispatchAt))
}

function notifyAmazonManualVerification(task) {
  const keyword = String(task?.keyword || '').trim() || '当前关键词'
  const message = `「${keyword}」需要人机验证。请点一次「I am human」，完成后将自动续采整批。`
  try {
    chrome.notifications.create(AMAZON_VERIFY_NOTIFICATION_ID, {
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: 'RGT：亚马逊人机验证',
      message,
      priority: 2,
      requireInteraction: true
    }, () => void chrome.runtime.lastError)
  } catch (_) { /* notifications permission or unsupported */ }
}

let imageSearchBusy = false
let imageSearchIntervalStarted = false
let lastImageSearchAt = 0
let amazonKeywordJobBusy = false
let amazonKeywordJobIntervalStarted = false
let amazonBatchOperations = Promise.resolve()
const amazonBatchDispatches = new Set()
/** jobId -> { promise, resolve, settled } — poll waits for top-N scrape to finish */
const imageSearchScrapeWaiters = new Map()
const IMAGE_SEARCH_SCRAPE_WAIT_MS = 120000

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.remove(['token','username','password'])
  reloadProductTabs()
  findWorkbench().catch(()=>{})
  chrome.alarms.create('rgt-planner', { delayInMinutes: 0.1, periodInMinutes: 1 })
  startImageSearchPolling()
  startAmazonKeywordJobPolling()
  scheduleAmazonBatchUpdate()
})

chrome.runtime.onStartup.addListener(() => {
  reloadDmsTabs()
  chrome.alarms.create('rgt-planner', { delayInMinutes: 0.1, periodInMinutes: 1 })
  startImageSearchPolling()
  startAmazonKeywordJobPolling()
  scheduleAmazonBatchUpdate()
})

startImageSearchPolling()
startAmazonKeywordJobPolling()
initializeAutorun()

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm?.name === 'rgt-planner') {
    runAmazonKeywordJobPollCycle()
    checkSchedule().catch(error => console.warn('调度连接暂不可用',error.message))
    return
  }
  if (alarm?.name === AMAZON_BATCH_ALARM) {
    scheduleAmazonBatchUpdate()
    return
  }
  if (!alarm || alarm.name !== IMAGE_SEARCH_ALARM) return
  runImageSearchPollCycle()
  // Re-arm one-shot alarm (periodInMinutes may be clamped to 1m by Chrome)
  chrome.alarms.create(IMAGE_SEARCH_ALARM, { delayInMinutes: 0.05 })
})

chrome.tabs.onRemoved.addListener((tabId) => {
  chrome.storage.session?.remove('marketResearch:' + tabId).catch(() => {})
  scheduleAmazonBatchUpdate({ closedTabId: tabId })
})

function handleAmazonBatchCommand(message, sender, sendResponse) {
  const { type, payload } = message
  const action = type === 'RGT_AMAZON_BATCH_START'
    ? () => startAmazonKeywordBatch(payload, sender, message.requestId)
    : type === 'RGT_AMAZON_BATCH_STATUS'
      ? () => getAmazonKeywordBatch(payload?.batchId)
      : type === 'RGT_AMAZON_BATCH_PAUSE'
        ? () => pauseAmazonKeywordBatch()
        : type === 'RGT_AMAZON_BATCH_RESUME'
          ? () => resumeAmazonKeywordBatch()
          : type === 'RGT_AMAZON_BATCH_STOP'
            ? () => stopAmazonKeywordBatch()
            : type === 'RGT_AMAZON_BATCH_CONTROL_STATE'
              ? () => getAmazonBatchControlState()
              : null
  if (!action) return false
  queueAmazonBatchOperation(action)
    .then(batch => sendResponse({
      ok: true,
      batch,
      control: batch?.status || null,
      schedulerVersion: 2
    }))
    .catch(error => sendResponse({ ok: false, error: error.message || String(error), schedulerVersion: 2 }))
  return true
}

function startImageSearchPolling() {
  chrome.alarms.create(IMAGE_SEARCH_ALARM, { delayInMinutes: 0.05 })
  if (!imageSearchIntervalStarted) {
    imageSearchIntervalStarted = true
    setInterval(runImageSearchPollCycle, IMAGE_SEARCH_POLL_MS)
  }
  runImageSearchPollCycle()
}

function startAmazonKeywordJobPolling() {
  if (!amazonKeywordJobIntervalStarted) {
    amazonKeywordJobIntervalStarted = true
    setInterval(runAmazonKeywordJobPollCycle, AMAZON_KEYWORD_JOB_POLL_MS)
  }
  runAmazonKeywordJobPollCycle()
}

function runImageSearchPollCycle() {
  pollImageSearchJobs().catch((err) => {
    console.warn('[RGT] image-search poll failed:', err && err.message ? err.message : err)
  })
}

function runAmazonKeywordJobPollCycle() {
  pollAmazonKeywordBatchJobs().catch((err) => {
    console.warn('[RGT] amazon-keyword job poll failed:', err && err.message ? err.message : err)
  })
}

function handleImageSearchMessage(message, sendResponse) {
  const jobId = message.jobId != null ? Number(message.jobId) : null
  // Bound DMS jobs: only wake the claim queue (avoid double-open with poll).
  if (jobId != null && Number.isFinite(jobId)) {
    runImageSearchPollCycle()
    sendResponse({ ok: true, message: '已唤醒图搜队列' })
    return false
  }
  const imageUrl = (message.imageUrl || '').trim()
  if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) {
    sendResponse({ ok: false, error: '图片网址无效' })
    return false
  }
  const meta = {
    jobId: null,
    sourceAsin: (message.sourceAsin || '').trim().toUpperCase() || null,
    sourceRawId: message.sourceRawId != null ? Number(message.sourceRawId) : null
  }
  // ACK immediately so DMS page can detect the extension quickly;
  // download + tab upload continue in background.
  open1688ImageSearch(imageUrl, meta).catch((err) => {
    console.warn('[RGT] 1688 image search failed:', err && err.message ? err.message : err)
  })
  sendResponse({ ok: true, message: '已交给插件打开 1688 图搜' })
  return false
}

function ensureScrapeWaiter(jobId) {
  const id = Number(jobId)
  if (!Number.isFinite(id)) return null
  let waiter = imageSearchScrapeWaiters.get(id)
  if (!waiter) {
    let resolve
    const promise = new Promise((res) => {
      resolve = res
    })
    waiter = { promise, resolve, settled: false }
    imageSearchScrapeWaiters.set(id, waiter)
  }
  return waiter
}

function resolveScrapeWaiter(jobId, result) {
  const id = Number(jobId)
  if (!Number.isFinite(id)) return
  const waiter = imageSearchScrapeWaiters.get(id)
  if (!waiter || waiter.settled) return
  waiter.settled = true
  waiter.resolve(result || { ok: true })
  imageSearchScrapeWaiters.delete(id)
}

async function waitForJobScrape(jobId, timeoutMs) {
  const waiter = ensureScrapeWaiter(jobId)
  if (!waiter) return { skipped: true }
  const ms = timeoutMs > 0 ? timeoutMs : IMAGE_SEARCH_SCRAPE_WAIT_MS
  const result = await Promise.race([
    waiter.promise,
    sleep(ms).then(() => ({ timedOut: true }))
  ])
  if (result && result.timedOut) {
    resolveScrapeWaiter(jobId, { timedOut: true })
  }
  return result
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (['RGT_RESEARCH_OPEN', 'RGT_RESEARCH_STATUS', 'RGT_RESEARCH_SENT', 'RGT_RESEARCH_PROGRESS', 'RGT_RESEARCH_REPLY'].includes(message?.type)) {
    return handleResearchMessage(message, _sender, sendResponse)
  }
  if (!message) return false
  if (message.type === 'RGT_INGEST') {
    ingestOne(message.payload)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }))
    return true
  }
  if (message.type === 'RGT_INGEST_BATCH') {
    ingestSearchBatch(message.payload, _sender)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }))
    return true
  }
  if (message.type === 'RGT_CANDIDATE_ASINS_EXISTS') {
    apiPost('/api/extension/candidate-asins/exists', message.payload || {})
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }))
    return true
  }
  if (handleAmazonBatchCommand(message, _sender, sendResponse)) return true
  if (message.type === 'RGT_AMAZON_MANUAL_VERIFICATION') {
    queueAmazonBatchOperation(() => pauseAmazonForVerification(_sender))
      .then(ok => sendResponse({ ok })).catch(error => sendResponse({ ok: false, error: error.message }))
    return true
  }
  if (message.type === 'RGT_AMAZON_BATCH_TAB_READY') {
    queueAmazonBatchOperation(() => getAmazonBatchTaskForTab(_sender))
      .then((task) => sendResponse({ ok: true, task }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }))
    return true
  }
  if (['RGT_AMAZON_BATCH_READY', 'RGT_AMAZON_BATCH_PROGRESS', 'RGT_AMAZON_BATCH_TASK_FINISHED'].includes(message.type)) {
    queueAmazonBatchOperation(() => updateAmazonBatchFromTab(message.type, message.payload, _sender))
      .then(accepted => sendResponse({ ok: accepted }))
      .catch(error => sendResponse({ ok: false, error: error.message || String(error) }))
    return true
  }
  if (message.type === 'RGT_SCRAPE_ALL_VARIANTS') {
    scrapeAllVariants(message.payload)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }))
    return true
  }
  if (message.type === 'RGT_ENRICH_ASINS') {
    enrichAsinsFromSearch(message.payload)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }))
    return true
  }
  if (message.type === 'RGT_OPEN_DMS_CLEAN') {
    openDmsClean()
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }))
    return true
  }
  if (message.type === 'RGT_SCRAPE_1688_OFFERS') {
    scrape1688Offers(message.payload)
      .then((data) => sendResponse({ ok: true, ...data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }))
    return true
  }
  if (message.type === 'RGT_OPEN_1688_MANAGE') {
    openDms1688Manage()
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }))
    return true
  }
  if (message.type === 'RGT_1688_IMAGE_SEARCH') {
    return handleImageSearchMessage(message, sendResponse)
  }
  if (AUTORUN_CONTROLS.has(message.type)) {
    return handleAutorunControl(message, _sender, sendResponse)
  }
  if (message.type === 'RGT_SELECTION_GET_TASK') {
    getAutorunTask(_sender, message.observeOnly === true)
      .then(task => sendResponse({ ok: true, ...task }))
      .catch(() => sendResponse({ ok: false, task: null, paused: true }))
    return true
  }
  if (message.type === 'RGT_SELECTION_APPLY') {
    applyAutorunFromChatgpt(message, _sender)
      .then(data => sendResponse({ ok: true, ...data }))
      .catch(error => sendResponse({ ok: false, error: error.message, retryable: !!error.retryable }))
    return true
  }
  if (message.type === 'RGT_SELECTION_RECOVER') {
    recoverAutorunTab(message, _sender)
      .then(data => sendResponse(data))
      .catch(error => sendResponse({ ok: false, error: error.message }))
    return true
  }
  if (message.type === 'RGT_SELECTION_CLAIM_SEND') {
    claimAutorunSend(message, _sender)
      .then(() => sendResponse({ ok: true }))
      .catch(error => sendResponse({ ok: false, error: error.message, paused: !!error.paused }))
    return true
  }
  if (message.type === 'RGT_SELECTION_RETRY_UNSENT') {
    retryUnsentAutorun(message, _sender)
      .then(() => sendResponse({ ok: true }))
      .catch(error => sendResponse({ ok: false, error: error.message || '当前组不能重试', paused: !!error.paused }))
    return true
  }
  if (['RGT_SELECTION_SUBMITTED', 'RGT_SELECTION_PROGRESS', 'RGT_SELECTION_WAIT_TIMEOUT'].includes(message.type)) {
    updateAutorunFromChatgpt(message, _sender)
      .then(ok => sendResponse({ ok }))
      .catch(() => sendResponse({ ok: false }))
    return true
  }
  return false
})

// Called only by the local RGT workbench through externally_connectable.
// Never return the persistent device credential to a tab.
let linking = Promise.resolve()
async function deviceLink(message, sender) {
  const { token,apiBase }=await getConfig()
  if(token) {
    const result=await fetch(apiBase+'/api/auth/me',{
      headers:{Authorization:'Bearer '+token},redirect:'error',signal:AbortSignal.timeout(5000)
    })
    if(result.ok) {
      const body=await result.json()
      return {state:body.data?.username===message.username?'connected':'other'}
    }
    if(result.status!==401) return {state:'offline'}
    if(message.renew!==true) return {state:'blocked'}
  }
  if(message.type==='RGT_DEVICE_STATUS') return {state:'new'}
  if(typeof message.code!=='string' || !/^[A-Za-z0-9_-]{22}$/.test(message.code)) return {state:'offline'}
  const base='http://'+new URL(sender.url).hostname+':8080'
  const resp=await fetch(base+'/api/devices/pair',{
    method:'POST',headers:{'Content-Type':'application/json'},redirect:'error',
    body:JSON.stringify({code:message.code}),signal:AbortSignal.timeout(5000)
  })
  if(!resp.ok) return {state:'offline'}
  const body=await resp.json()
  if(!body.success || !body.data?.token?.startsWith('device_')) return {state:'offline'}
  await chrome.storage.local.set({apiBase:base,deviceKey:body.data.token})
  return {state:'connected'}
}

async function findWorkbench() {
  const {token}=await getConfig()
  if(token) return
  const tabs=await chrome.tabs.query({url:['http://localhost:5173/*','http://127.0.0.1:5173/*']})
  if(tabs.length) return
  const url='http://127.0.0.1:5173/'
  const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(3000)})
  if(response.ok && (await response.text()).includes('RGT')) await chrome.tabs.create({url,active:false})
}

chrome.runtime.onMessageExternal.addListener((message, sender, sendResponse) => {
  if (!message) return false
  const url = (sender && sender.url) || ''
  if (!/^https?:\/\/(127\.0\.0\.1|localhost):5173\//i.test(url)) {
    sendResponse({ ok: false, error: '来源未授权' })
    return false
  }
  if (message.type === 'RGT_DESK_WAKE') {
    if (sender.id || sender.frameId!==0 || !sender.tab || !url.startsWith('http://')) return false
    runAmazonKeywordJobPollCycle()
    checkSchedule().then(()=>sendResponse({state:'ok'})).catch(()=>sendResponse({state:'offline'}))
    return true
  }
  if (message.type === 'RGT_DEVICE_STATUS' || message.type === 'RGT_DEVICE_CONNECT') {
    if (sender.id || sender.frameId!==0 || !sender.tab || !url.startsWith('http://')) return false
    linking=linking.then(()=>deviceLink(message,sender)).catch(()=>({state:'offline'}))
    linking.then(sendResponse)
    return true
  }
  if (message.type === 'RGT_1688_IMAGE_SEARCH') {
    return handleImageSearchMessage(message, sendResponse)
  }
  if (handleAmazonBatchCommand(message, sender, sendResponse)) return true
  sendResponse({ ok: false, error: '未知消息类型' })
  return false
})


function waitSelectionTabComplete(tabId, timeoutMs) {
  return new Promise((resolve) => {
    let done = false
    const finish = () => {
      if (done) return
      done = true
      try {
        chrome.tabs.onUpdated.removeListener(onUpdated)
      } catch (_) {
        /* ignore */
      }
      resolve()
    }
    const timer = setTimeout(finish, timeoutMs || 20000)
    function onUpdated(id, info) {
      if (id !== tabId) return
      if (info.status === 'complete') {
        clearTimeout(timer)
        finish()
      }
    }
    chrome.tabs.onUpdated.addListener(onUpdated)
    chrome.tabs
      .get(tabId)
      .then((t) => {
        if (t && t.status === 'complete') {
          clearTimeout(timer)
          finish()
        }
      })
      .catch(() => {})
  })
}

/** Chrome 错误页 / 网络不可达（content script 往往未注入） */
function isChatgptNetworkErrorTab(tab) {
  if (!tab) return false
  const url = String(tab.url || tab.pendingUrl || '')
  const title = String(tab.title || '')
  if (/^chrome-error:\/\//i.test(url) || /chromewebdata/i.test(url)) return true
  if (
    /无法访问此网站|This site can['’]?t be reached|ERR_CONNECTION_|ERR_NAME_NOT_RESOLVED|ERR_TUNNEL|ERR_TIMED_OUT|ERR_PROXY|ERR_SSL|ERR_CERT|DNS_PROBE/i.test(
      title
    )
  ) {
    return true
  }
  return false
}

async function getSelectionTabNetworkBlock(tabId) {
  if (tabId == null) return ''
  try {
    const tab = await chrome.tabs.get(tabId)
    if (isChatgptNetworkErrorTab(tab)) {
      return 'ChatGPT 网络不可达，请检查代理/VPN 后继续选品'
    }
  } catch (_) {
    /* tab gone */
  }
  return ''
}

async function sendSelectionMessage(tabId, message) {
  return chrome.tabs.sendMessage(tabId, message)
}

async function waitComposerReady(tabId, timeoutMs, task) {
  const deadline = Date.now() + (timeoutMs || 25000)
  let last = null
  while (Date.now() < deadline) {
    const netBlock = await getSelectionTabNetworkBlock(tabId)
    if (netBlock) {
      console.info(`[RGT] selection block=network_unreachable tab=${tabId}`)
      return {
        ready: false,
        blocked: true,
        detail: { blocked: true, blocker: netBlock, network: true }
      }
    }
    try {
      const resp = await sendSelectionMessage(tabId, {
        type: 'RGT_SELECTION_PING', batchId: task?.batchId, createdAt: task?.createdAt
      })
      last = resp
      if (resp && resp.blocked) {
        return { ready: false, blocked: true, detail: resp }
      }
      if (resp && resp.composerReady) {
        return { ready: true, detail: resp }
      }
      // Script alive but still booting / generating — keep waiting
      if (resp && resp.running) {
        await new Promise((r) => setTimeout(r, 800))
        continue
      }
    } catch (_) {
      /* content script not injected yet — may be chrome-error page */
    }
    await new Promise((r) => setTimeout(r, 600))
  }
  const netBlock = await getSelectionTabNetworkBlock(tabId)
  if (netBlock) {
    return {
      ready: false,
      blocked: true,
      detail: { blocked: true, blocker: netBlock, network: true }
    }
  }
  return { ready: false, blocked: false, detail: last }
}

async function pingSelectionFill(tabId, quick, task) {
  if (tabId == null) return
  if (!quick) {
    await waitSelectionTabComplete(tabId, 20000)
    await new Promise((r) => setTimeout(r, 1200))
  } else {
    await new Promise((r) => setTimeout(r, 400))
  }

  const earlyNet = await getSelectionTabNetworkBlock(tabId)
  if (earlyNet) {
    console.info(`[RGT] selection block=network_unreachable early tab=${tabId}`)
    throw new Error(earlyNet)
  }

  // Handshake: wait until content reports composer ready (or timeout)
  const gate = await waitComposerReady(tabId, quick ? 12000 : 25000, task)
  if (gate.blocked) {
    throw new Error(gate.detail?.blocker || 'ChatGPT 页面需要登录或人工处理')
  }

  for (let i = 0; i < 6; i++) {
    const netBlock = await getSelectionTabNetworkBlock(tabId)
    if (netBlock) throw new Error(netBlock)
    try {
      const resp = await sendSelectionMessage(tabId, {
        type: 'RGT_SELECTION_FILL', batchId: task?.batchId, createdAt: task?.createdAt
      })
      if (resp && resp.deferred) {
        // Content busy — retry shortly
        await new Promise((r) => setTimeout(r, 1500))
        continue
      }
      if (resp?.ok || resp?.paused) return
    } catch (err) {
      const again = await getSelectionTabNetworkBlock(tabId)
      if (again) throw new Error(again)
      await new Promise((r) => setTimeout(r, quick ? 600 : 1200))
    }
  }
  const lateNet = await getSelectionTabNetworkBlock(tabId)
  if (lateNet) throw new Error(lateNet)
  throw new Error('ChatGPT 页面未响应，请打开页面并确认已登录')
}


async function queryDmsTabs() {
  return chrome.tabs.query({
    url: ['http://127.0.0.1:5173/*', 'http://localhost:5173/*']
  })
}


async function sendToTabs(tabs, message) {
  await Promise.all(
    (tabs || [])
      .filter((t) => t.id != null)
      .map((t) => chrome.tabs.sendMessage(t.id, message).catch(() => {}))
  )
}


async function reloadDmsTabs() {
  try {
    const tabs = await chrome.tabs.query({
      url: ['http://127.0.0.1:5173/*', 'http://localhost:5173/*']
    })
    await Promise.all(
      (tabs || [])
        .filter((t) => t.id != null)
        .map((t) => chrome.tabs.reload(t.id).catch(() => {}))
    )
  } catch (_) {
    /* ignore */
  }
}

async function reloadProductTabs() {
  try {
    const tabs = await chrome.tabs.query({
      url: [
        ...amazonMarkets.map(({ domain }) => `*://*.${domain}/*`),
        '*://*.temu.com/*',
        '*://*.1688.com/*',
        'http://127.0.0.1:5173/*',
        'http://localhost:5173/*'
      ]
    })
    await PromiseAllSettledReload(tabs)
  } catch (_) {
    /* ignore if tabs permission missing on first paint */
  }
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer)
  const chunk = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

async function fetchImageAsDataUrl(imageUrl) {
  let resp
  try {
    resp = await fetch(imageUrl, { credentials: 'omit', cache: 'no-cache' })
  } catch (_) {
    throw new Error('无法下载图片，请检查网址或网络')
  }
  if (!resp.ok) throw new Error(`下载图片失败 HTTP ${resp.status}`)
  const contentType = (resp.headers.get('content-type') || '').split(';')[0].trim()
  const buf = await resp.arrayBuffer()
  if (!buf || !buf.byteLength) throw new Error('图片内容为空')
  if (buf.byteLength > 3.5 * 1024 * 1024) throw new Error('图片超过 3.5MB，请换较小图')
  const mime = contentType && contentType.startsWith('image/') ? contentType : 'image/jpeg'
  return `data:${mime};base64,${arrayBufferToBase64(buf)}`
}

function buildImageSearchResultUrl(imageId, meta) {
  const id = encodeURIComponent(String(imageId))
  let url = `${IMAGE_SEARCH_URL}&imageId=${id}&imageIdList=${id}`
  const m = meta || {}
  if (m.jobId != null && Number.isFinite(Number(m.jobId))) {
    url += `&rgtJobId=${encodeURIComponent(String(m.jobId))}`
  }
  if (m.sourceAsin) {
    url += `&rgtAsin=${encodeURIComponent(String(m.sourceAsin))}`
  }
  if (m.sourceRawId != null && Number.isFinite(Number(m.sourceRawId))) {
    url += `&rgtRawId=${encodeURIComponent(String(m.sourceRawId))}`
  }
  return url
}

async function rememberMatchContext(meta) {
  const m = meta || {}
  if (m.jobId == null && !m.sourceAsin) return
  try {
    await chrome.storage.local.set({
      rgtPendingMatch: {
        jobId: m.jobId != null ? Number(m.jobId) : null,
        sourceAsin: m.sourceAsin || null,
        sourceRawId: m.sourceRawId != null ? Number(m.sourceRawId) : null,
        at: Date.now()
      }
    })
  } catch (_) { /* ignore */ }
}

async function readMatchContext() {
  try {
    const stored = await chrome.storage.local.get(['rgtPendingMatch'])
    const m = stored && stored.rgtPendingMatch
    if (!m || typeof m !== 'object') return null
    // Expire after 2 hours
    if (m.at && Date.now() - Number(m.at) > 2 * 60 * 60 * 1000) return null
    return m
  } catch (_) {
    return null
  }
}

async function openDmsPage(path) {
  const url = `http://localhost:5173/${path.replace(/^\//, '')}`
  const alt = `http://127.0.0.1:5173/${path.replace(/^\//, '')}`
  const match = path.replace(/^\//, '')
  try {
    const tabs = await chrome.tabs.query({
      url: ['http://localhost:5173/*', 'http://127.0.0.1:5173/*']
    })
    const hit = (tabs || []).find((t) => t.id != null && new RegExp(match, 'i').test(t.url || ''))
    if (hit) {
      await chrome.tabs.update(hit.id, { active: true })
      if (hit.windowId != null) await chrome.windows.update(hit.windowId, { focused: true }).catch(() => {})
      return
    }
    const any = (tabs || []).find((t) => t.id != null)
    if (any) {
      await chrome.tabs.update(any.id, { url, active: true })
      if (any.windowId != null) await chrome.windows.update(any.windowId, { focused: true }).catch(() => {})
      return
    }
  } catch (_) { /* ignore */ }
  try {
    await chrome.tabs.create({ url, active: true })
  } catch (_) {
    await chrome.tabs.create({ url: alt, active: true })
  }
}

async function openDmsClean() {
  return openDmsPage('candidate-data')
}

async function openDms1688Manage() {
  const url = 'http://localhost:5173/products-1688'
  const alt = 'http://127.0.0.1:5173/products-1688'
  try {
    const tabs = await chrome.tabs.query({
      url: ['http://localhost:5173/*', 'http://127.0.0.1:5173/*']
    })
    const hit = (tabs || []).find((t) => t.id != null && /products-1688/i.test(t.url || ''))
    if (hit) {
      await chrome.tabs.update(hit.id, { active: true, url: hit.url && hit.url.includes('products-1688') ? undefined : url })
      if (hit.windowId != null) await chrome.windows.update(hit.windowId, { focused: true }).catch(() => {})
      return
    }
    const any = (tabs || []).find((t) => t.id != null)
    if (any) {
      await chrome.tabs.update(any.id, { url, active: true })
      if (any.windowId != null) await chrome.windows.update(any.windowId, { focused: true }).catch(() => {})
      return
    }
  } catch (_) { /* ignore */ }
  try {
    await chrome.tabs.create({ url, active: true })
  } catch (_) {
    await chrome.tabs.create({ url: alt, active: true })
  }
}

async function findOrOpen1688SessionTab() {
  const existing = await chrome.tabs.query({ url: ['*://*.1688.com/*'] })
  const usable = (existing || []).find((t) => t.id != null && t.url && !/login\.|passport\.|punish/i.test(t.url))
  if (usable) return usable.id

  const tab = await chrome.tabs.create({ url: SESSION_WARM_URL, active: false })
  const tabId = tab.id
  if (tabId == null) throw new Error('无法打开 1688 会话页')
  await waitTabComplete(tabId, IMAGE_SEARCH_TAB_TIMEOUT_MS)
  await sleep(800)
  const info = await chrome.tabs.get(tabId).catch(() => null)
  const currentUrl = (info && info.url) || ''
  if (/login\.1688\.com|login\.taobao\.com|passport\.|punish|captcha/i.test(currentUrl)) {
    throw new Error('1688 需要登录或验证，请先在 Chrome 登录 1688 后再试')
  }
  return tabId
}

async function mtopUploadWithRetry(tabId, dataUrl) {
  let lastErr = null
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const resp = await chrome.tabs.sendMessage(tabId, {
        type: 'RGT_1688_MTOP_UPLOAD',
        dataUrl
      })
      if (resp && resp.ok && resp.data && resp.data.imageId) return resp.data
      lastErr = new Error((resp && resp.error) || 'MTOP 上传失败')
    } catch (e) {
      lastErr = e
      // Content script may not be ready yet
    }
    await sleep(700)
  }
  throw lastErr || new Error('图搜上传失败，请刷新 1688 后重试')
}

async function open1688ImageSearch(imageUrl, meta) {
  const url = (imageUrl || '').trim()
  if (!url) throw new Error('图片网址为空')
  if (!/^https?:\/\//i.test(url)) throw new Error('图片网址无效')

  const context = {
    jobId: meta && meta.jobId != null ? Number(meta.jobId) : null,
    sourceAsin: meta && meta.sourceAsin ? String(meta.sourceAsin).trim().toUpperCase() : null,
    sourceRawId: meta && meta.sourceRawId != null ? Number(meta.sourceRawId) : null
  }
  await rememberMatchContext(context)

  const gap = Date.now() - lastImageSearchAt
  if (lastImageSearchAt && gap < IMAGE_SEARCH_MIN_GAP_MS) {
    await sleep(IMAGE_SEARCH_MIN_GAP_MS - gap)
  }

  const dataUrl = await fetchImageAsDataUrl(url)
  const sessionTabId = await findOrOpen1688SessionTab()

  let imageId = null
  try {
    const uploaded = await mtopUploadWithRetry(sessionTabId, dataUrl)
    imageId = uploaded.imageId
  } catch (err) {
    // Fallback: open bare image-search page for manual upload; still fail the job (no fake success)
    await chrome.tabs.create({ url: IMAGE_SEARCH_URL, active: true }).catch(() => {})
    const msg = err && err.message ? err.message : String(err)
    throw new Error(`${msg}（已打开图搜页，请手动上传；任务记为失败）`)
  }

  const resultUrl = buildImageSearchResultUrl(imageId, context)
  const resultTab = await chrome.tabs.create({ url: resultUrl, active: true })
  const resultTabId = resultTab.id
  if (resultTabId == null) throw new Error('无法打开图搜结果页')

  await waitTabComplete(resultTabId, IMAGE_SEARCH_TAB_TIMEOUT_MS).catch(() => {})
  await sleep(600)
  const info = await chrome.tabs.get(resultTabId).catch(() => null)
  const currentUrl = (info && info.url) || ''
  if (/login\.1688\.com|login\.taobao\.com|passport\.|punish|captcha/i.test(currentUrl)) {
    throw new Error('1688 需要登录或验证，请先在 Chrome 登录 1688 后再试')
  }

  lastImageSearchAt = Date.now()
  return { tabId: resultTabId, imageUrl: url, imageId, resultUrl, ...context }
}

async function PromiseAllSettledReload(tabs) {
  await Promise.all(
    (tabs || [])
      .filter((t) => t.id != null)
      .map((t) => chrome.tabs.reload(t.id).catch(() => {}))
  )
}

async function getConfig() {
  const stored = await chrome.storage.local.get(['apiBase','deviceKey'])
  return { apiBase: stored.apiBase || DEFAULTS.apiBase, token:stored.deviceKey }
}

async function ensureToken() {
  const cfg = await getConfig()
  if (!cfg.token) throw new Error('请打开本机 RGT 控制台，登录后自动连接')
  return cfg.token
}

let checkingDesk
function checkSchedule() {
  if (!checkingDesk) checkingDesk=runDesk().finally(()=>{ checkingDesk=null })
  return checkingDesk
}

async function runDesk() {
  const { token } = await getConfig()
  if (!token) return
  const run=await readAutorun()
  const collecting=['RUNNING','PAUSED'].includes((await getAmazonKeywordBatch())?.status)
  let job=await apiPost('/api/planner/work',{
    wave:run?.deskWave, status:run?.status, cursor:run?.cursor || 0, collecting,
    matrix:run?.deskWave && run.batch ? {
      id:run.batch.batchId, size:run.batch.expectedIds.length, submission:run.batch.submissionState || 'preparing'
    } : undefined,
    error:run?.status==='paused' ? String(run.error||'').slice(0,280) : ''
  })
  if (collecting || AUTORUN_ACTIVE.has(run?.status)) return
  if (job?.legacy) job=await apiPost('/api/planner/claim',{})
  if (job?.reviewIds?.length) {
    await autorunSerial(async()=>{
      const current=await readAutorun()
      if(job.wave && current?.deskWave===job.wave) return
      await controlAutorun({type:'RGT_AUTORUN_START',ids:job.reviewIds,rows:3,cols:6,
        deskWave:job.wave, direction:job.direction})
    })
    return
  }
  if (!job?.id) return
  const url = 'https://chatgpt.com/#rgt-research=' + encodeURIComponent(job.id)
  const tabs = await chrome.tabs.query({ url: 'https://chatgpt.com/*' })
  if (!tabs.some(tab => tab.url === url || tab.pendingUrl === url)) await chrome.tabs.create({url,active:true})
}

async function apiRequest(method, path, payload, retried) {
  const token = await ensureToken(false)
  const { apiBase } = await getConfig()
  const opts = {
    method,
    headers: {
      Authorization: `Bearer ${token}`
    }
  }
  if (payload !== undefined) {
    opts.headers['Content-Type'] = 'application/json'
    opts.body = JSON.stringify(payload)
  }
  let resp
  try {
    resp = await fetch(`${apiBase}${path}`, { ...opts, redirect:'error', signal:AbortSignal.timeout(60000) })
  } catch (_) {
    throw Object.assign(new Error(`无法连接后端 ${apiBase}，请确认已启动`), { retryable: true })
  }

  if (resp.status === 401) throw new Error('设备授权失效，请到选品中心重新授权')
  if (resp.status === 403) throw new Error('当前设备无此操作权限')
  const body = await resp.json().catch(() => ({}))
  if (!resp.ok || body.success === false) {
    throw Object.assign(new Error(body.message || `HTTP ${resp.status}`), { retryable: [502,503,504].includes(resp.status) })
  }
  return body.data
}

async function apiPost(path, payload, retried) {
  return apiRequest('POST', path, payload === undefined ? {} : payload, retried)
}

async function apiGet(path, retried) {
  return apiRequest('GET', path, undefined, retried)
}

function amazonSiteHost(site) {
  const market = amazonMarkets.find(entry => entry.site === site)
  if (!market) throw new Error('无法识别 Amazon 站点：' + site)
  return 'www.' + market.domain
}

function normalizeAmazonBatchPageRange(startPage, endPage) {
  const start = Number.parseInt(startPage, 10)
  const end = Number.parseInt(endPage, 10)
  const startValue = Number.isFinite(start) ? Math.min(9999, Math.max(1, start)) : 1
  const endValue = Number.isFinite(end) ? Math.min(9999, Math.max(0, end)) : 0
  return {
    startPage: startValue,
    endPage: endValue > 0 && endValue < startValue ? startValue : endValue
  }
}

async function getAmazonKeywordBatch(batchId) {
  const stored = await chrome.storage.local.get([AMAZON_BATCH_STORAGE_KEY])
  const batch = stored && stored[AMAZON_BATCH_STORAGE_KEY]
  return batch && (!batchId || batch.batchId === batchId) ? batch : null
}

async function saveAmazonKeywordBatch(batch) {
  batch.updatedAt = Date.now()
  await chrome.storage.local.set({ [AMAZON_BATCH_STORAGE_KEY]: batch })
}

function amazonBatchSearchUrl(batch, task) {
  const host = amazonSiteHost(batch.site)
  const url = new URL(`https://${host}/s`)
  url.searchParams.set('k', task.keyword)
  const startPage = Number(batch.startPage) || 1
  // Amazon page 1 should omit page=; page=1 can confuse pagination / soft-nav.
  if (startPage > 1) url.searchParams.set('page', String(startPage))
  return url.toString()
}

function queueAmazonBatchOperation(action) {
  const result = amazonBatchOperations.then(action)
  amazonBatchOperations = result.catch(() => {})
  return result
}

function scheduleAmazonBatchUpdate(event) {
  queueAmazonBatchOperation(() => reconcileAmazonBatch(event)).catch(error => {
    console.warn('[RGT] Amazon batch scheduler:', error.message || error)
  })
}

async function startAmazonKeywordBatch(payload = {}, sender, requestId) {
  const previous = await getAmazonKeywordBatch()
  if (requestId && previous?.requestId === requestId) return previous
  if (payload.resumeBatchId && previous?.batchId !== payload.resumeBatchId) {
    throw new Error('旧批次已被替换，请在批量关键词里重新提交剩余关键词')
  }

  const keywords = []
  const seen = new Set(payload.resumeBatchId ? previous.tasks.map(task => task.keyword.toLocaleLowerCase()) : [])
  for (const raw of Array.isArray(payload.keywords) ? payload.keywords : []) {
    const keyword = String(raw || '').trim()
    const key = keyword.toLocaleLowerCase()
    if (!keyword || seen.has(key)) continue
    seen.add(key)
    keywords.push(keyword)
  }
  if (!keywords.length && payload.resumeBatchId) return previous
  if (!keywords.length) throw new Error('请至少提供 1 个关键词')
  if (seen.size > AMAZON_BATCH_MAX_KEYWORDS) throw new Error('一次最多采集 100 个不同关键词')
  const batchId = previous?.batchId && payload.resumeBatchId
    ? previous.batchId
    : `amz-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  const taskOffset = payload.resumeBatchId ? previous.tasks.length : 0
  const tasks = keywords.map((keyword, index) => ({
    taskId: `${batchId}-${taskOffset + index + 1}`,
    keyword,
    status: 'QUEUED',
    tabId: null,
    pagesDone: 0,
    itemCount: 0,
    ingestedCount: 0,
    sellerSpriteCount: null,
    error: ''
  }))
  if (payload.resumeBatchId) {
    previous.tasks.push(...tasks)
    previous.status = 'RUNNING'
    await chrome.alarms.create(AMAZON_BATCH_ALARM, { delayInMinutes: 1 })
    await saveAmazonKeywordBatch(previous)
    scheduleAmazonBatchUpdate()
    return previous
  }
  if (previous?.status === 'RUNNING' || previous?.status === 'PAUSED') throw new Error('已有关键词批量任务正在运行或暂停，请查看当前进度')
  // Do not replace an unacknowledged final report with a new batch.
  if (previous?.serverJobId && !previous.serverCompleted) await completeServerAmazonKeywordJob(previous)

  const site = String(payload.site || 'US').trim().toUpperCase()
  amazonSiteHost(site)
  const range = normalizeAmazonBatchPageRange(payload.startPage, payload.endPage)
  const waitSellerSprite = payload.waitSellerSprite === false || payload.waitSellerSprite === 0
    || payload.waitSellerSprite === '0' || payload.waitSellerSprite === 'false'
    ? false
    : true
  const batch = {
    batchId,
    requestId: requestId || null,
    status: 'RUNNING',
    site,
    ...range,
    waitSellerSprite,
    activeTaskId: null,
    returnTabId: sender?.tab?.id ?? null,
    windowId: sender?.tab?.windowId ?? null,
    serverJobId: payload.serverJobId || null,
    serverCompleted: false,
    createdAt: Date.now(),
    tasks
  }
  await chrome.alarms.create(AMAZON_BATCH_ALARM, { delayInMinutes: 1 })
  await saveAmazonKeywordBatch(batch)
  scheduleAmazonBatchUpdate()
  return batch
}

function isAmazonBatchTaskTerminal(task) {
  return task.status === 'COMPLETED' || task.status === 'FAILED' || task.status === 'CANCELLED'
}

async function getAmazonBatchControlState() {
  const batch = await getAmazonKeywordBatch()
  return batch || { status: null }
}

async function syncServerAmazonKeywordJobStatus(batch, action) {
  const jobId = batch?.serverJobId
  if (!jobId) return
  if (action === 'pause') {
    await apiPost(`/api/extension/amazon-keyword-batches/${jobId}/pause`, {})
    return
  }
  if (action === 'resume' || action === 'running') {
    await apiPost(`/api/extension/amazon-keyword-batches/${jobId}/running`, {
      batchId: batch.batchId || null
    })
  }
}

async function pauseAmazonKeywordBatch() {
  const batch = await getAmazonKeywordBatch()
  if (!batch || batch.status !== 'RUNNING') {
    throw new Error('当前没有进行中的批量采集')
  }
  batch.status = 'PAUSED'
  await chrome.alarms.clear(AMAZON_BATCH_ALARM)
  for (const task of batch.tasks) {
    if (task.status === 'QUEUED' || task.status === 'LOADING') {
      await closeAmazonBatchTab(batch, task)
      task.tabId = null
      task.tabCleaned = true
      task.status = 'QUEUED'
      task.dispatched = false
      task.deadline = null
    }
  }
  await saveAmazonKeywordBatch(batch)
  await syncServerAmazonKeywordJobStatus(batch, 'pause').catch(() => {})
  return batch
}

async function resumeAmazonKeywordBatch() {
  const batch = await getAmazonKeywordBatch()
  if (!batch || batch.status !== 'PAUSED') {
    throw new Error('当前没有已暂停的批量采集')
  }
  if (batch.verificationTaskId) throw new Error('请先人工完成亚马逊人机验证并回到原搜索页')
  batch.status = 'RUNNING'
  // Stay serial after a challenge so we do not immediately re-trigger checks.
  batch.forceSerial = true
  batch.nextDispatchAt = Date.now() + AMAZON_BATCH_POST_VERIFY_GAP_MS
  for (const task of batch.tasks) {
    if (task.status === 'PAUSED') {
      task.status = 'READY'
      task.dispatched = false
      task.deadline = Date.now() + AMAZON_BATCH_PAGE_MS + AMAZON_BATCH_POST_VERIFY_GAP_MS
    }
  }
  await saveAmazonKeywordBatch(batch)
  await syncServerAmazonKeywordJobStatus(batch, 'resume').catch(() => {})
  try { chrome.notifications.clear(AMAZON_VERIFY_NOTIFICATION_ID, () => void chrome.runtime.lastError) } catch (_) {}
  scheduleAmazonBatchUpdate()
  return batch
}

async function stopAmazonKeywordBatch() {
  const batch = await getAmazonKeywordBatch()
  if (!batch || (batch.status !== 'RUNNING' && batch.status !== 'PAUSED')) {
    throw new Error('当前没有可停止的批量采集')
  }
  for (const task of batch.tasks) {
    if (isAmazonBatchTaskTerminal(task)) continue
    task.status = 'CANCELLED'
    task.error = task.error || '已停止'
    await closeAmazonBatchTab(batch, task)
    task.tabCleaned = true
    task.tabId = null
  }
  batch.activeTaskId = null
  batch.status = batch.tasks.some(task => task.status === 'COMPLETED') ? 'COMPLETED' : 'FAILED'
  await saveAmazonKeywordBatch(batch)
  await chrome.alarms.clear(AMAZON_BATCH_ALARM)
  await completeServerAmazonKeywordJob(batch).catch(() => {})
  if (batch.returnTabId != null) await chrome.tabs.update(batch.returnTabId, { active: true }).catch(() => {})
  return batch
}

function amazonBatchTaskPayload(batch, task) {
  return {
    batchId: batch.batchId,
    taskId: task.taskId,
    keyword: task.keyword,
    startPage: batch.startPage,
    endPage: batch.endPage,
    waitSellerSprite: batch.waitSellerSprite !== false,
    status: task.status
  }
}

function matchesAmazonBatchSearch(url, batch, task) {
  try {
    const page = new URL(url)
    const host = amazonSiteHost(batch.site)
    return page.protocol === 'https:' && (page.hostname === host || page.hostname === host.slice(4))
      && /^\/s(?:\/|$)/i.test(page.pathname)
      && page.searchParams.get('k')?.trim().toLocaleLowerCase() === task.keyword.toLocaleLowerCase()
  } catch (_) {
    return false
  }
}

// Only observe verification state. No interaction with the security challenge.
async function pauseAmazonForVerification(sender) {
  const batch = await getAmazonKeywordBatch()
  const task = batch?.tasks.find(t => t.tabId === sender?.tab?.id && !isAmazonBatchTaskTerminal(t))
  if (!task) return false
  if (batch.status === 'PAUSED' && batch.verificationTaskId === task.taskId) {
    await chrome.tabs.update(task.tabId, { active: true }).catch(() => {})
    notifyAmazonManualVerification(task)
    return true
  }
  if (batch.status !== 'RUNNING') return batch.status === 'PAUSED'
  batch.status = 'PAUSED'
  batch.verificationTaskId = task.taskId
  batch.forceSerial = true
  batch.nextDispatchAt = Date.now() + AMAZON_BATCH_POST_VERIFY_GAP_MS
  task.status = 'PAUSED'
  task.error = '等待人工完成亚马逊人机验证'
  task.dispatched = false
  task.deadline = null
  if (batch.activeTaskId === task.taskId) batch.activeTaskId = null
  // Park other tabs so we do not keep hammering Amazon during the challenge.
  for (const other of batch.tasks) {
    if (other.taskId === task.taskId || isAmazonBatchTaskTerminal(other)) continue
    if (other.tabId == null) {
      if (other.status === 'READY' || other.status === 'LOADING') {
        other.status = 'QUEUED'
        other.dispatched = false
        other.deadline = null
      }
      continue
    }
    await closeAmazonBatchTab(batch, other)
    other.tabId = null
    other.tabCleaned = true
    other.dispatched = false
    other.deadline = null
    if (other.status === 'RUNNING' || other.status === 'READY' || other.status === 'LOADING' || other.status === 'PAUSED') {
      other.status = other.pagesDone > 0 || other.currentPage > 0 ? 'PAUSED' : 'QUEUED'
      if (other.status === 'PAUSED') other.error = other.error || '因人机验证串行暂停'
    }
  }
  await saveAmazonKeywordBatch(batch)
  await chrome.alarms.clear(AMAZON_BATCH_ALARM)
  await syncServerAmazonKeywordJobStatus(batch, 'pause').catch(() => {})
  if (sender?.tab?.windowId != null) {
    await chrome.windows.update(sender.tab.windowId, { focused: true }).catch(() => {})
  }
  await chrome.tabs.update(task.tabId, { active: true }).catch(() => {})
  notifyAmazonManualVerification(task)
  return true
}

async function getAmazonBatchTaskForTab(sender) {
  const batch = await getAmazonKeywordBatch()
  if (!batch || sender?.tab?.id == null) return null
  const task = batch.tasks.find(item => item.tabId === sender.tab.id && !isAmazonBatchTaskTerminal(item))
  if (!task || !matchesAmazonBatchSearch(sender.url, batch, task)) return null
  if (batch.status === 'PAUSED' && batch.verificationTaskId === task.taskId) {
    // Back on the matching search page after the challenge — clear gate and resume whole batch.
    delete batch.verificationTaskId
    task.error = ''
    task.status = 'PAUSED'
    await saveAmazonKeywordBatch(batch)
    await resumeAmazonKeywordBatch()
    const fresh = await getAmazonKeywordBatch()
    const resumed = fresh?.tasks.find(item => item.taskId === task.taskId) || task
    return amazonBatchTaskPayload(fresh || batch, { ...resumed, status: resumed.status === 'RUNNING' ? 'RUNNING' : 'READY' })
  }
  return batch.status === 'RUNNING' ? amazonBatchTaskPayload(batch, task) : null
}

function failAmazonBatchTask(batch, task, error) {
  task.status = 'FAILED'
  task.error = error
  if (batch.activeTaskId === task.taskId) batch.activeTaskId = null
}

async function closeAmazonBatchTab(batch, task) {
  if (task.tabId == null) return
  const tab = await chrome.tabs.get(task.tabId).catch(() => null)
  if (!tab) return
  const url = tab.pendingUrl || tab.url
  if (matchesAmazonBatchSearch(url, batch, task) || (task.openedHere && url === 'about:blank')) {
    await chrome.tabs.remove(task.tabId).catch(() => {})
  }
}

async function updateAmazonBatchFromTab(type, payload, sender) {
  if (!payload?.batchId || !payload.taskId || sender?.tab?.id == null) return false
  const batch = await getAmazonKeywordBatch(payload.batchId)
  const task = batch?.tasks.find(item => item.taskId === payload.taskId && item.tabId === sender.tab.id)
  if (!task) return false
  if (isAmazonBatchTaskTerminal(task)) return type === 'RGT_AMAZON_BATCH_TASK_FINISHED'

  if (type === 'RGT_AMAZON_BATCH_READY') {
    if (batch.status !== 'RUNNING') return false
    if (!matchesAmazonBatchSearch(sender.url, batch, task)) return false
    if (task.status === 'QUEUED' || task.status === 'LOADING') {
      task.status = 'READY'
      await saveAmazonKeywordBatch(batch)
      scheduleAmazonBatchUpdate()
    }
    return true
  }

  const canUpdateRunning = task.status === 'RUNNING' && batch.activeTaskId === task.taskId
  if (!canUpdateRunning && !(type === 'RGT_AMAZON_BATCH_TASK_FINISHED' && task.status === 'RUNNING')) {
    return false
  }
  task.pagesDone = Math.max(task.pagesDone || 0, Number(payload.pagesDone) || 0)
  task.itemCount = Math.max(task.itemCount || 0, Number(payload.itemCount) || 0)
  task.ingestedCount = Math.max(task.ingestedCount || 0, Number(payload.ingestedCount) || 0)
  if (payload.sellerSpriteCount != null) task.sellerSpriteCount = Number(payload.sellerSpriteCount) || 0
  if (payload.skippedCount != null) task.skippedCount = Number(payload.skippedCount) || 0
  if (payload.currentPage != null) task.currentPage = Number(payload.currentPage) || 0
  if (payload.pageAdded != null) task.pageAdded = Number(payload.pageAdded) || 0
  if (type === 'RGT_AMAZON_BATCH_PROGRESS') {
    task.deadline = Date.now() + (payload.enriching ? AMAZON_BATCH_ENRICH_MS : AMAZON_BATCH_PAGE_MS)
    await saveAmazonKeywordBatch(batch)
    return true
  }

  if (payload.paused) {
    task.status = 'PAUSED'
    task.dispatched = false
    batch.activeTaskId = null
    await saveAmazonKeywordBatch(batch)
    return true
  }

  if (payload.ok) {
    task.status = 'COMPLETED'
    batch.activeTaskId = null
    if (batch.forceSerial) batch.nextDispatchAt = Date.now() + AMAZON_BATCH_KEYWORD_GAP_MS
  } else if (payload.cancelled) {
    task.status = 'CANCELLED'
    task.error = String(payload.error || '已停止')
    batch.activeTaskId = null
  } else {
    failAmazonBatchTask(batch, task, String(payload.error || '采集失败'))
  }
  await saveAmazonKeywordBatch(batch)
  if (batch.status === 'RUNNING') scheduleAmazonBatchUpdate()
  return true
}

async function reconcileAmazonBatch(event = {}) {
  const batch = await getAmazonKeywordBatch()
  if (batch?.status !== 'RUNNING') return
  await chrome.alarms.create(AMAZON_BATCH_ALARM, { delayInMinutes: 1 })
  const now = Date.now()
  const deferNewWork = amazonBatchShouldDeferDispatch(batch, now)
  const maxTabs = amazonBatchMaxOpenTabs(batch)
  for (const task of batch.tasks) {
    if (isAmazonBatchTaskTerminal(task)) {
      if (task.tabId != null && !task.tabCleaned) {
        await closeAmazonBatchTab(batch, task)
        task.tabCleaned = true
        await saveAmazonKeywordBatch(batch)
      }
      continue
    }
    if (task.tabId == null && task.status === 'QUEUED') continue
    if (task.deadline == null) {
      task.deadline = now + (task.status === 'RUNNING' ? AMAZON_BATCH_PAGE_MS : AMAZON_BATCH_LOAD_MS)
      task.openedHere = true
    }
    const deadline = task.deadline
    const closed = task.tabId == null || task.tabId === event.closedTabId
    const dispatchFailed = task.taskId === event.failedTaskId && task.tabId === event.failedTabId
    if (!closed && !dispatchFailed && (task.status === 'READY' || now < deadline)) continue

    failAmazonBatchTask(batch, task, closed ? '搜索标签页已关闭'
      : dispatchFailed ? event.error
        : task.status === 'RUNNING' ? '页面采集或入库超时' : '搜索页未就绪，可能遇到验证或页面加载失败')
    await saveAmazonKeywordBatch(batch)
    await closeAmazonBatchTab(batch, task)
    task.tabCleaned = true
    await saveAmazonKeywordBatch(batch)
  }

  if (!deferNewWork && !batch.activeTaskId) {
    const task = batch.tasks.find(item => item.status === 'READY')
    if (task) {
      task.status = 'RUNNING'
      task.dispatched = false
      task.deadline = Date.now() + AMAZON_BATCH_PAGE_MS
      batch.activeTaskId = task.taskId
      await saveAmazonKeywordBatch(batch)
    }
  }
  const active = batch.tasks.find(task => task.taskId === batch.activeTaskId)
  if (!deferNewWork && active && active.dispatched !== true && !amazonBatchDispatches.has(active.taskId)) {
    active.dispatched = false
    await saveAmazonKeywordBatch(batch)
    launchAmazonBatchTask(batch, active)
  }

  let openCount = batch.tasks.filter(task => task.tabId != null && !isAmazonBatchTaskTerminal(task)).length
  for (const task of batch.tasks) {
    if (deferNewWork) break
    if (openCount >= maxTabs) break
    if (task.status !== 'QUEUED' || task.tabId != null) continue
    try {
      const options = { url: 'about:blank', active: false }
      if (batch.windowId != null) options.windowId = batch.windowId
      const tab = await chrome.tabs.create(options).catch(error => {
        if (options.windowId == null) throw error
        return chrome.tabs.create({ url: options.url, active: false })
      })
      task.tabId = tab.id
      task.openedHere = true
      task.status = 'LOADING'
      task.deadline = Date.now() + AMAZON_BATCH_LOAD_MS
      if (batch.forceSerial) batch.nextDispatchAt = Date.now() + AMAZON_BATCH_KEYWORD_GAP_MS
      await saveAmazonKeywordBatch(batch)
      await chrome.tabs.update(tab.id, { url: amazonBatchSearchUrl(batch, task) })
      openCount += 1
    } catch (error) {
      failAmazonBatchTask(batch, task, `无法打开搜索页：${error.message || error}`)
      await saveAmazonKeywordBatch(batch)
      await closeAmazonBatchTab(batch, task)
      task.tabCleaned = true
      await saveAmazonKeywordBatch(batch)
    }
  }

  if (batch.tasks.every(isAmazonBatchTaskTerminal)) {
    batch.status = batch.tasks.some(task => task.status === 'COMPLETED') ? 'COMPLETED' : 'FAILED'
    await saveAmazonKeywordBatch(batch)
    await chrome.alarms.clear(AMAZON_BATCH_ALARM)
    if (batch.returnTabId != null) await chrome.tabs.update(batch.returnTabId, { active: true }).catch(() => {})
    await completeServerAmazonKeywordJob(batch).catch((err) => {
      console.warn('[RGT] amazon-keyword job complete failed:', err && err.message ? err.message : err)
    })
  }
}

async function pollAmazonKeywordBatchJobs() {
  if (amazonKeywordJobBusy) return
  amazonKeywordJobBusy = true
  try {
    const local = await getAmazonKeywordBatch()
    if (local?.status === 'RUNNING' || local?.status === 'PAUSED') {
      if (local.serverJobId) await reportAmazonProgress(local)
      return
    }
    if (local?.serverJobId && !local.serverCompleted) {
      await queueAmazonBatchOperation(async () => {
        const current = await getAmazonKeywordBatch(local.batchId)
        if (current && ['COMPLETED','FAILED'].includes(current.status)) await completeServerAmazonKeywordJob(current)
      })
      return
    }

    const job = await apiPost('/api/extension/amazon-keyword-batches/claim', {})
    if (!job || !job.id) return

    try {
      const keywords = Array.isArray(job.keywords) ? job.keywords : []
      const batch = await queueAmazonBatchOperation(() => startAmazonKeywordBatch({
        keywords,
        site: job.site || 'US',
        startPage: job.startPage,
        endPage: job.endPage,
        waitSellerSprite: job.waitSellerSprite !== false,
        serverJobId: job.id
      }, null, `server-job-${job.id}`))
      // startAmazonKeywordBatch already persisted the id. Never overwrite newer tab progress.
      // If this acknowledgement is lost, the next heartbeat will confirm the claimed job.
      await apiPost(`/api/extension/amazon-keyword-batches/${job.id}/running`, {
        batchId: batch.batchId, trackReceipts:true
      }).catch(error => console.warn('[RGT] 等待下次采集进度确认', error.message))
    } catch (err) {
      const msg = err && err.message ? err.message : String(err)
      await apiPost(`/api/extension/amazon-keyword-batches/${job.id}/complete`, {
        ok: false,
        error: msg
      }).catch(() => {})
      console.warn('[RGT] amazon-keyword job start failed:', msg)
    }
  } finally {
    amazonKeywordJobBusy = false
  }
}

function amazonProgress(batch) {
  return {
    batchId: batch.batchId,
    tasks: batch.tasks.map(t => ({
      keyword: t.keyword, status: t.status, pagesDone: t.pagesDone || 0,
      itemCount: t.itemCount || 0, ingestedCount: t.ingestedCount || 0,
      skippedCount: t.skippedCount || 0, error: String(t.error || '').slice(0, 240)
    }))
  }
}

let lastAmazonReport
async function reportAmazonProgress(batch) {
  const report = amazonProgress(batch)
  const snapshot = JSON.stringify(report)
  if (lastAmazonReport?.snapshot === snapshot && Date.now() - lastAmazonReport.at < 45000) return
  await apiPost(`/api/extension/amazon-keyword-batches/${batch.serverJobId}/progress`, report)
  lastAmazonReport = { snapshot, at: Date.now() }
}

async function completeServerAmazonKeywordJob(batch) {
  const jobId = batch?.serverJobId
  if (!jobId || batch.serverCompleted) return
  const ok = batch.status === 'COMPLETED'
  const failedTasks = (batch.tasks || []).filter(task => task.status === 'FAILED')
  const error = ok
    ? null
    : (failedTasks[0]?.error || '关键词批量采集失败')
  await apiPost(`/api/extension/amazon-keyword-batches/${jobId}/complete`, {
    ok,
    error: ok ? undefined : error,
    progress: amazonProgress(batch)
  })
  batch.serverCompleted = true
  await saveAmazonKeywordBatch(batch)
  checkSchedule().catch(() => {})
}

async function launchAmazonBatchTask(batch, task) {
  amazonBatchDispatches.add(task.taskId)
  try {
    await chrome.tabs.update(task.tabId, { active: true })
    const response = await chrome.tabs.sendMessage(task.tabId, {
      type: 'RGT_AMAZON_BATCH_RUN',
      payload: amazonBatchTaskPayload(batch, task)
    })
    if (!response?.ok) throw new Error(response?.error || '采集页未能启动')
    await queueAmazonBatchOperation(async () => {
      const current = await getAmazonKeywordBatch(batch.batchId)
      const running = current?.tasks.find(item => item.taskId === task.taskId && item.status === 'RUNNING')
      if (!running) return
      running.dispatched = true
      await saveAmazonKeywordBatch(current)
    })
  } catch (error) {
    scheduleAmazonBatchUpdate({ failedTaskId: task.taskId, failedTabId: task.tabId, error: error.message || String(error) })
  } finally {
    amazonBatchDispatches.delete(task.taskId)
  }
}

async function pollImageSearchJobs() {
  if (imageSearchBusy) return
  imageSearchBusy = true
  try {
    const job = await apiPost('/api/extension/image-search-jobs/claim', {})
    if (!job || !job.id) return
    // Register waiter before opening so auto top-N scrape can resolve it.
    ensureScrapeWaiter(job.id)
    try {
      await open1688ImageSearch(job.imageUrl, {
        jobId: job.id,
        sourceAsin: job.sourceAsin || null,
        sourceRawId: job.sourceRawId != null ? job.sourceRawId : null
      })
      const scrapeResult = await waitForJobScrape(job.id, IMAGE_SEARCH_SCRAPE_WAIT_MS)
      if (scrapeResult && scrapeResult.timedOut) {
        console.warn('[RGT] image-search scrape wait timed out for job', job.id)
      }
      await apiPost(`/api/extension/image-search-jobs/${job.id}/complete`, { ok: true })
    } catch (err) {
      const msg = err && err.message ? err.message : String(err)
      resolveScrapeWaiter(job.id, { ok: false, error: msg })
      await apiPost(`/api/extension/image-search-jobs/${job.id}/complete`, {
        ok: false,
        error: msg
      }).catch(() => {})
      console.warn('[RGT] image-search job failed:', msg)
    }
  } finally {
    imageSearchBusy = false
  }
}

function ingestOne(payload) {
  return apiPost('/api/extension/ingest', payload)
}

// Bind only the active search tab to its server job. Manual pages and detail captures stay independent.
async function ingestSearchBatch(payload, sender) {
  const {dispatch:ignored, ...input}=payload || {}
  if (input.detailVariants || !input.items?.length || input.items[0].platform!=='AMAZON') return ingestBatch(input)
  const batch=await getAmazonKeywordBatch()
  const task=batch?.tasks?.find(t=>t.tabId!=null && t.tabId===sender?.tab?.id)
  if (batch?.serverJobId && task) {
    if (task.taskId!==batch.activeTaskId || task.status!=='RUNNING' ||
        !matchesAmazonBatchSearch(sender.url || sender.tab.url, batch, task)) {
      throw Error('搜索页与当前派单不一致，请查看采集进度')
    }
    input.dispatch={jobId:batch.serverJobId, batchId:batch.batchId, keyword:task.keyword}
  }
  return ingestBatch(input)
}

function ingestBatch(payload) {
  return apiPost('/api/extension/ingest-batch', payload)
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms))
}

function waitTabComplete(tabId, timeoutMs) {
  return new Promise((resolve, reject) => {
    let done = false
    const timer = setTimeout(() => {
      if (done) return
      done = true
      chrome.tabs.onUpdated.removeListener(onUpdated)
      reject(new Error('变体页加载超时'))
    }, timeoutMs)

    function finish(ok, err) {
      if (done) return
      done = true
      clearTimeout(timer)
      chrome.tabs.onUpdated.removeListener(onUpdated)
      if (ok) resolve()
      else reject(err || new Error('变体页加载失败'))
    }

    function onUpdated(id, info) {
      if (id !== tabId) return
      if (info.status === 'complete') finish(true)
    }

    chrome.tabs.onUpdated.addListener(onUpdated)
    chrome.tabs.get(tabId).then((tab) => {
      if (tab && tab.status === 'complete') finish(true)
    }).catch((e) => finish(false, e))
  })
}

async function scrapeVariantInTab(origin, asin, waitSellerSprite) {
  const url = `${origin.replace(/\/$/, '')}/dp/${asin}`
  const tab = await chrome.tabs.create({ url, active: false })
  const tabId = tab.id
  if (tabId == null) throw new Error(`无法打开变体页 ${asin}`)

  try {
    await waitTabComplete(tabId, VARIANT_TAB_TIMEOUT_MS)
    // Give content script a moment to inject
    await sleep(600)

    let lastErr = null
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const resp = await chrome.tabs.sendMessage(tabId, { type: 'RGT_SCRAPE_PAGE', waitSellerSprite })
        if (resp && resp.ok && resp.item) {
          const actualAsin = resp.item.platformProductId
          if (actualAsin !== asin) {
            throw new Error(`商品页 ASIN 与请求不符：${actualAsin || '未识别'}`)
          }
          return resp.item
        }
        lastErr = new Error((resp && resp.error) || '变体页未返回数据')
      } catch (e) {
        lastErr = e
      }
      await sleep(500)
    }
    throw lastErr || new Error(`变体 ${asin} 抓取失败`)
  } finally {
    try {
      await chrome.tabs.remove(tabId)
    } catch (_) { /* ignore */ }
  }
}

function offerDetailUrl(offerId) {
  return `https://detail.1688.com/offer/${encodeURIComponent(String(offerId))}.html`
}

function randomOfferGapMs() {
  return OFFER_SCRAPE_GAP_BASE_MS + Math.floor(Math.random() * (OFFER_SCRAPE_GAP_JITTER_MS + 1))
}

async function scrape1688OfferInTab(offerId) {
  const id = String(offerId || '').trim()
  if (!/^\d{6,}$/.test(id)) throw new Error(`无效 offerId: ${offerId}`)
  const tab = await chrome.tabs.create({ url: offerDetailUrl(id), active: false })
  const tabId = tab.id
  if (tabId == null) throw new Error(`无法打开详情 ${id}`)

  try {
    await waitTabComplete(tabId, OFFER_TAB_TIMEOUT_MS)
    await sleep(700)

    let lastErr = null
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const resp = await chrome.tabs.sendMessage(tabId, { type: 'RGT_SCRAPE_PAGE' })
        if (resp && resp.ok && resp.item) {
          if (!resp.item.platformProductId) {
            resp.item.platformProductId = id
            resp.item.sku = id
          }
          resp.item.platform = 'ALIBABA_1688'
          return resp.item
        }
        lastErr = new Error((resp && resp.error) || '详情页未返回数据')
      } catch (e) {
        lastErr = e
      }
      await sleep(500)
    }
    throw lastErr || new Error(`offer ${id} 抓取失败`)
  } finally {
    try {
      await chrome.tabs.remove(tabId)
    } catch (_) { /* ignore */ }
  }
}

/**
 * Serially open clean detail URLs for top-N 1688 offers (no ad/tracker jump links).
 * Gap 4–6s between offers to reduce risk control triggers.
 */
async function scrape1688Offers(payload) {
  const rawOffers = Array.isArray(payload && payload.offers) ? payload.offers : []
  const rawIds = (payload && payload.offerIds) || []
  const offerMeta = []
  const offerIds = []
  const seen = new Set()
  for (const row of rawOffers) {
    const id = String((row && row.offerId) || '').trim()
    if (!/^\d{6,}$/.test(id) || seen.has(id)) continue
    seen.add(id)
    offerIds.push(id)
    offerMeta.push({
      offerId: id,
      title: row && row.title ? String(row.title).trim().slice(0, 200) : undefined,
      imageUrl: row && row.imageUrl ? String(row.imageUrl).trim() : undefined
    })
    if (offerIds.length >= 3) break
  }
  if (!offerIds.length) {
    for (const raw of rawIds) {
      const id = String(raw || '').trim()
      if (!/^\d{6,}$/.test(id) || seen.has(id)) continue
      seen.add(id)
      offerIds.push(id)
      offerMeta.push({ offerId: id })
      if (offerIds.length >= 3) break
    }
  }
  if (!offerIds.length) throw new Error('没有可抓取的 offerId')

  const stored = await readMatchContext()
  const jobId =
    payload && payload.jobId != null
      ? Number(payload.jobId)
      : stored && stored.jobId != null
        ? Number(stored.jobId)
        : null
  const sourceAsin =
    (payload && payload.sourceAsin) ||
    (stored && stored.sourceAsin) ||
    null
  const sourceRawId =
    payload && payload.sourceRawId != null
      ? Number(payload.sourceRawId)
      : stored && stored.sourceRawId != null
        ? Number(stored.sourceRawId)
        : null

  if (jobId != null && Number.isFinite(jobId)) {
    ensureScrapeWaiter(jobId)
  }

  let scrapeOutcome = null
  try {
  // Report top-3 as 待抓取 before scraping (requires job bound to ASIN)
  if (jobId != null && Number.isFinite(jobId) && sourceAsin) {
    try {
      await apiPost(`/api/extension/image-search-jobs/${jobId}/offers`, {
        offerIds,
        offers: offerMeta
      })
    } catch (e) {
      console.warn('[RGT] report offers failed:', e && e.message ? e.message : e)
    }
  }

  const items = []
  const errors = []

  for (let i = 0; i < offerIds.length; i++) {
    const offerId = offerIds[i]
    try {
      const item = await scrape1688OfferInTab(offerId)
      if (jobId != null && Number.isFinite(jobId)) item.imageSearchJobId = jobId
      if (sourceAsin) item.sourceAsin = String(sourceAsin).toUpperCase()
      if (sourceRawId != null && Number.isFinite(sourceRawId)) item.sourceRawId = sourceRawId
      await ingestOne(item)
      items.push(item)
    } catch (e) {
      const msg = `${offerId}: ${e.message || e}`
      errors.push(msg)
      console.warn('[RGT] 1688 offer scrape failed:', msg)
      if (jobId != null || sourceAsin) {
        // best-effort: leave as 待抓取 / mark failed via ingest path only when clean fails
      }
    }
    if (i < offerIds.length - 1) await sleep(randomOfferGapMs())
  }

  if (!items.length) {
    throw new Error(errors[0] || '全部 offer 抓取失败')
  }

  scrapeOutcome = {
    count: items.length,
    failed: errors.length,
    errors: errors.slice(0, 5),
    offerIds,
    jobId,
    sourceAsin
  }
  return scrapeOutcome
  } catch (err) {
    if (jobId != null && Number.isFinite(jobId)) {
      resolveScrapeWaiter(jobId, { ok: false, error: err && err.message ? err.message : String(err) })
    }
    throw err
  } finally {
    if (scrapeOutcome && jobId != null && Number.isFinite(jobId)) {
      resolveScrapeWaiter(jobId, { ok: true, ...scrapeOutcome })
    }
    // Only jump to 1688管理 when the claim queue is empty (batch-friendly).
    if (scrapeOutcome) {
      try {
        const pending = await apiGet('/api/extension/image-search-jobs/pending-count')
        const pendingCount = pending && pending.count != null ? Number(pending.count) : 0
        if (!pendingCount) {
          openDms1688Manage().catch(() => {})
        }
      } catch (_) {
        openDms1688Manage().catch(() => {})
      }
    }
  }
}

/**
 * Open each variant /dp/ASIN in a background tab, scrape full fields, then batch ingest.
 * Avoids reusing title/images from the current page for every ASIN.
 */
async function scrapeAllVariants(payload) {
  const asins = (payload && payload.asins) || []
  const origin = (payload && payload.origin) || ''
  if (!asins.length) throw new Error('没有可抓取的变体 ASIN')
  if (!origin) throw new Error('缺少站点 origin')

  const items = []
  const errors = []

  for (let i = 0; i < asins.length; i++) {
    const asin = asins[i]
    try {
      const item = await scrapeVariantInTab(origin, asin, payload?.waitSellerSprite)
      items.push(item)
    } catch (e) {
      errors.push(`${asin}: ${e.message || e}`)
    }
    if (i < asins.length - 1) await sleep(VARIANT_SCRAPE_GAP_MS)
  }

  if (!items.length) {
    throw new Error(errors[0] || '全部变体抓取失败')
  }

  const data = await ingestBatch({ items, detailVariants: true })
  if (data?.items?.length !== items.length || data.items.some(r => r.destination !== 'clean' || r.status !== 'RAW' || !r.id)) {
    throw new Error('变体未确认写入标准化清洗，请检查后端版本')
  }
  return {
    count: items.length,
    failed: errors.length,
    errors: errors.slice(0, 5),
    data
  }
}

function randomEnrichGapMs() {
  return ENRICH_GAP_BASE_MS + Math.floor(Math.random() * (ENRICH_GAP_JITTER_MS + 1))
}

/**
 * Add detail-page fields to recommended candidates, preserving the search card metrics.
 */
async function enrichAsinsFromSearch(payload) {
  const origin = (payload && payload.origin) || ''
  const rawAsins = (payload && payload.asins) || []
  const cardAttrs = (payload && payload.cardAttrs) || {}
  if (!origin) throw new Error('缺少站点 origin')
  const seen = new Set()
  const asins = []
  rawAsins.forEach((raw) => {
    const asin = String(raw || '').trim().toUpperCase()
    if (!asin || seen.has(asin)) return
    seen.add(asin)
    asins.push(asin)
  })
  if (!asins.length) throw new Error('没有可补全的 ASIN')
  const limited = asins.slice(0, MAX_ENRICH_ASINS)

  const items = []
  const errors = []
  for (let i = 0; i < limited.length; i++) {
    const asin = limited[i]
    try {
      const item = await scrapeVariantInTab(origin, asin, payload?.waitSellerSprite)
      const searchAttrs = cardAttrs[asin] || {}
      const detailAttrs = item.attrs || {}
      const attrs = { ...searchAttrs, ...detailAttrs, enrichedFromDp: true }
      const spriteFields = new Set([...(searchAttrs.ssFields || []), ...(detailAttrs.ssFields || [])])
      for (const key of spriteFields) {
        attrs[key] = detailAttrs[key] ?? searchAttrs[key]
      }
      if (searchAttrs.sellerSprite || detailAttrs.sellerSprite) {
        attrs.sellerSprite = true
        attrs.ssComplete = Boolean(searchAttrs.ssComplete || detailAttrs.ssComplete)
        attrs.ssStatus = attrs.ssComplete ? 'ok' : 'partial'
        attrs.ssMessage = attrs.ssComplete ? '卖家精灵核心参数已齐' : '已读取部分字段'
        attrs.ssFields = [...spriteFields]
      }
      item.source = 'browser-extension-search'
      item.attrs = attrs
      items.push(item)
    } catch (e) {
      errors.push(`${asin}: ${e.message || e}`)
    }
    if (i < limited.length - 1) await sleep(randomEnrichGapMs())
  }

  if (!items.length) {
    throw new Error(errors[0] || '全部详情补全失败')
  }

  const data = await ingestBatch({ items })
  return {
    count: items.length,
    failed: errors.length,
    errors: errors.slice(0, 5),
    data
  }
}

// The workbench opens a fresh ChatGPT tab with only the opaque research ID.
// Keep credentials in the extension and bind subsequent messages to that tab.
function handleResearchMessage(message, sender, respond) {
  async function handle() {
    const url = new URL(sender.url)
    if (url.origin !== 'https://chatgpt.com' || sender.frameId !== 0 || sender.tab?.id == null) {
      throw new Error('请从选品中心的调查记录打开 ChatGPT')
    }
    const slot = 'marketResearch:' + sender.tab.id
    const stored = (await chrome.storage.session.get(slot))[slot]
    const supplied = (url.pathname === '/' || /^\/c\/[a-z0-9-]+\/?$/i.test(url.pathname)) && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(message.id || '') && message.id
    if (message.type === 'RGT_RESEARCH_OPEN') {
      const id = supplied || stored?.id
      if (!id) return {}
      const state = await apiPost('/api/market-research/' + id + '/open', {})
      if (!state.prompt) {
        await chrome.storage.session.remove(slot)
        return { done: true, status: state.status }
      }
      const sent = stored?.id === id && stored.sent === true
      await chrome.storage.session.set({ [slot]: { id, sent } })
      return { id, prompt: state.prompt, sent }
    }
    if (!stored || message.id !== stored.id) throw new Error('研究标签页与任务不匹配')
    if (message.type === 'RGT_RESEARCH_STATUS') {
      return apiGet('/api/market-research/' + stored.id + '/status')
    }
    if (message.type === 'RGT_RESEARCH_PROGRESS') {
      return apiPost('/api/market-research/' + stored.id + '/progress', { stage: message.stage })
    }
    if (message.type === 'RGT_RESEARCH_SENT') {
      await apiPost('/api/market-research/' + stored.id + '/progress', { stage: 'WAIT_REPLY' })
      await chrome.storage.session.set({ [slot]: { ...stored, sent: true } })
      return {}
    }
    if (message.reply?.runId !== stored.id) throw new Error('研究回复的编号不匹配')
    const result = await apiPost('/api/market-research/' + stored.id + '/reply', message.reply)
    await chrome.storage.session.remove(slot)
    if (result.jobId) runAmazonKeywordJobPollCycle()
    checkSchedule().catch(() => {})
    return { status: result.status }
  }
  handle().then(data => respond({ ok: true, ...data }), err => respond({ ok: false, error: err.message, retryable: err.retryable === true }))
  return true
}
