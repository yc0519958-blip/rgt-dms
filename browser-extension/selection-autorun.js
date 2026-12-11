const AUTORUN_KEY = 'rgtSelectionAutorun'
const AUTORUN_TOKEN_KEY = 'rgtSelectionAutorunAuth'
const AUTORUN_TAB_KEY = 'rgtSelectionAutorunTab'
const AUTORUN_ALARM = 'rgt-selection-autorun'
const AUTORUN_WAIT_MS = 6 * 60 * 1000
const AUTORUN_MAX_WAIT_MS = 13 * 60 * 1000
const AUTORUN_PROGRESS_MS = 20000
const AUTORUN_PHASES = new Set(['preparing', 'uploading', 'sending', 'waiting', 'generating', 'partial', 'applying', 'recovering', 'retrying'])
const AUTORUN_RETRY_MS = [5000, 20000]
const AUTORUN_ACTIVE = new Set(['preparing', 'waiting', 'paused'])
const AUTORUN_CONTROLS = new Set(['START', 'STATUS', 'PAUSE', 'RESUME', 'STOP', 'APPLY', 'FOCUS']
  .map(action => 'RGT_AUTORUN_' + action))

let autorunUpdates = Promise.resolve()
let autorunTickRunning = false
let autorunTickQueued = false
let autorunTimer
let autorunTaskCache

function autorunSerial(action) {
  const result = autorunUpdates.then(action)
  autorunUpdates = result.catch(() => {})
  return result
}

async function readAutorun() {
  const storage = await chrome.storage.local.get(AUTORUN_KEY)
  return storage[AUTORUN_KEY] || null
}

function autorunKeywordPlan(run) {
  const size = run.rows * run.cols
  let offset = 0
  let matrixCount = 0
  let matrixNumber = 0
  let keyword = ''
  let nextSize = size
  const keywordGroups = (run.groups || []).map(group => {
    const total = group.ids.length
    const processed = Math.max(0, Math.min(total, run.cursor - offset))
    const matrices = Math.ceil(total / size)
    if (run.cursor >= offset && run.cursor < offset + total) {
      keyword = group.keyword
      nextSize = Math.min(size, total - processed)
      matrixNumber = matrixCount + Math.floor(processed / size) + 1
    }
    offset += total
    matrixCount += matrices
    return { keyword: group.keyword, total, processed, matrices }
  })
  return { keywordGroups, keyword, nextSize, matrixCount: matrixCount || Math.ceil(run.ids.length / size),
    matrixNumber: matrixNumber || Math.min(matrixCount || Math.ceil(run.ids.length / size), Math.floor(run.cursor / size) + 1) }
}

function autorunSnapshot(run) {
  if (!run) return null
  const batch = run.batch
  const progress = batch?.progress
  return {
    ...autorunKeywordPlan(run),
    reviewPhase: run.review?.phase || "",
    reviewKeyword: run.review?.keyword || "",
    runId: run.runId,
    revision: run.revision,
    status: run.status,
    total: run.ids.length,
    cursor: run.cursor,
    rows: run.rows,
    cols: run.cols,
    batchId: batch?.batchId || '',
    updated: run.updated,
    skipped: run.skipped,
    error: run.error,
    inFlight: !!run.inFlight,
    phase: progress?.phase || (run.status === 'preparing' ? 'preparing' : ''),
    phaseMessage: progress?.message || '',
    parsedCount: progress?.parsedCount || 0,
    expectedCount: batch?.expectedIds.length || 0,
    lastActivityAt: progress?.at || 0,
    conversationUrl: batch?.conversationUrl || '',
    phaseHistory: batch?.phaseHistory || []
  }
}

async function saveAutorun(run) {
  run.revision = Math.max(Date.now(), (run.revision || 0) + 1)
  await chrome.storage.local.set({ [AUTORUN_KEY]: run })
  void queryDmsTabs()
    .then(tabs => sendToTabs(tabs, { type: 'RGT_AUTORUN_UPDATED', run: autorunSnapshot(run) }))
    .catch(() => {})
  if (run.status === 'preparing' || run.status === 'waiting' || run.inFlight || (run.batch?.pendingResult && run.retryAt)) {
    ensureAutorunAlarm()
  } else {
    void chrome.alarms.clear(AUTORUN_ALARM).catch(() => {})
  }
  return run
}

function ensureAutorunAlarm() {
  chrome.alarms.create(AUTORUN_ALARM, { delayInMinutes: 0.5, periodInMinutes: 0.5 })
}

function wakeAutorun(delay = 0) {
  clearTimeout(autorunTimer)
  autorunTimer = setTimeout(() => {
    void runAutorunTick().catch(error => console.warn('[RGT] 自动选品后台处理失败', error.message))
  }, delay)
}

function initializeAutorun() {
  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm?.name === AUTORUN_ALARM) wakeAutorun()
  })
  chrome.tabs.onRemoved.addListener(tabId => {
    void autorunSerial(async () => {
      const run = await readAutorun()
      if (!AUTORUN_ACTIVE.has(run?.status) || run.tabId !== tabId) return
      run.tabId = null
      if (run.batch?.pendingResult && run.retryAt) {
        await saveAutorun(run)
        wakeAutorun()
      } else if (run.batch?.submissionState) {
        await pauseAutorun(run, run.batch.conversationUrl
          ? '选品标签页已关闭。继续后将恢复 ChatGPT 原对话。'
          : '选品标签页已关闭。请从 ChatGPT 历史记录取回本组结果并手动回写。')
      } else {
        if (run.batch) run.batch.dispatchedAt = 0
        run.inFlight = false
        if (run.status === 'waiting') run.status = 'preparing'
        await saveAutorun(run)
        if (run.status === 'preparing') wakeAutorun()
      }
    }).catch(() => {})
  })
  // Chrome may clear alarms on browser restart.
  void readAutorun().then(run => {
    if (run?.status === 'preparing' || run?.status === 'waiting' || run?.inFlight || (run?.batch?.pendingResult && run.retryAt)) {
      ensureAutorunAlarm()
      wakeAutorun()
    }
  }).catch(() => {})
}

function isDmsSender(sender) {
  return /^http:\/\/(?:127\.0\.0\.1|localhost):5173\//i.test(sender?.url || sender?.tab?.url || '')
}

function isSelectionTab(sender, tabId) {
  return tabId != null && sender?.tab?.id === tabId &&
    /^https:\/\/(?:chatgpt\.com|chat\.openai\.com)\//i.test(sender?.url || sender?.tab?.url || '')
}

function isFreshSelectionPage(url) {
  if (!url) return false
  try {
    return new URL(url).pathname === '/'
  } catch {
    return false
  }
}

function conversationId(url) {
  try {
    // 支持 /c/uuid 与 /c/local-chatgpt:uuid（含 URL 编码冒号）
    const raw = new URL(url).pathname.match(/^\/c\/([^/]+)\/?$/i)?.[1] || ''
    return raw ? decodeURIComponent(raw) : ''
  } catch {
    return ''
  }
}

function normalizeConversationUrl(url) {
  if (typeof url !== 'string' || !/^https:\/\/(?:chatgpt\.com|chat\.openai\.com)\//i.test(url)) return ''
  try {
    const pathId = new URL(url).pathname.match(/^\/c\/([^/]+)\/?$/i)?.[1]
    if (!pathId) return ''
    return 'https://chatgpt.com/c/' + pathId
  } catch {
    return ''
  }
}

const SHARED_CHAT_GROUP_LIMIT = 5

function rememberSharedConversation(run, url) {
  const normalized = normalizeConversationUrl(url)
  if (!normalized || !run) return false
  let changed = false
  if (run.sharedConversationUrl !== normalized) {
    run.sharedConversationUrl = normalized
    changed = true
  }
  if (run.batch && run.batch.conversationUrl !== normalized) {
    run.batch.conversationUrl = normalized
    const id = conversationId(normalized)
    if (id && run.batch.conversationId !== id) run.batch.conversationId = id
    changed = true
  }
  return changed
}

async function ownsAutorunTab(run, tab) {
  if (typeof run.tabId !== 'number' || tab?.id !== run.tabId) return false
  const session = await chrome.storage.session.get(AUTORUN_TAB_KEY)
  const owned = session[AUTORUN_TAB_KEY]
  if (owned?.runId === run.runId && owned.tabId === tab.id) return true
  const savedConversation = run.batch?.conversationId ||
    conversationId(run.batch?.conversationUrl) ||
    conversationId(run.sharedConversationUrl)
  const tabConversation = conversationId(tab.url || '')
  if (tab.url !== autorunChatUrl(run.batch?.batchId || '') &&
      (!savedConversation || tabConversation.toLowerCase() !== savedConversation.toLowerCase())) return false
  if (!isSelectionTab({ tab }, run.tabId)) return false
  await rememberAutorunTab(run)
  return true
}

async function rememberAutorunTab(run) {
  await chrome.storage.session.set({ [AUTORUN_TAB_KEY]: { runId: run.runId, tabId: run.tabId } })
}

function handleAutorunControl(message, sender, sendResponse) {
  if (!isDmsSender(sender)) {
    sendResponse({ ok: false, error: '请在候选数据页操作自动选品' })
    return false
  }
  autorunSerial(() => controlAutorun(message))
    .then(run => sendResponse({ ok: true, run: autorunSnapshot(run) }))
    .catch(error => sendResponse({ ok: false, error: error.message || '自动选品操作失败' }))
  return true
}

async function controlAutorun(message) {
  const run = await readAutorun()
  if (message.type === 'RGT_AUTORUN_STATUS') return run
  if (message.type === 'RGT_AUTORUN_START') {
    if (AUTORUN_ACTIVE.has(run?.status)) throw new Error('已有自动选品任务，请先完成或结束当前任务')
    const ids = [...new Set((Array.isArray(message.ids) ? message.ids : [])
      .filter(id => Number.isSafeInteger(id) && id > 0))]
    if (message.keywordReview === true && !Array.isArray(message.groups)) throw new Error('整组复核缺少关键词分组，请刷新候选页并重载扩展')
    if (!ids.length) throw new Error('当前查询范围没有可处理的候选')
    const rows = Number(message.rows)
    const cols = Number(message.cols)
    if (!Number.isInteger(rows) || rows < 1 || rows > 10 || !Number.isInteger(cols) || cols < 1 || cols > 10) {
      throw new Error('矩阵布局无效')
    }
    let groups
    if (message.groups !== undefined) {
      if (!Array.isArray(message.groups)) throw new Error('关键词分组无效')
      const seen = new Set()
      const allowed = new Set(ids)
      groups = message.groups.map(group => {
        if (typeof group.keyword !== 'string' || !group.keyword.trim() || !Array.isArray(group.ids) || !group.ids.length) {
          throw new Error('关键词分组无效')
        }
        for (const id of group.ids) {
          if (!allowed.has(id) || seen.has(id)) throw new Error('关键词分组存在重复或未知商品')
          seen.add(id)
        }
        return { keyword: group.keyword, ids: group.ids }
      })
      if (seen.size !== ids.length) throw new Error('关键词分组缺少商品')
    }
    const next = {
      runId: crypto.randomUUID(),
      revision: run?.revision || 0,
      status: 'preparing',
      ids: groups ? groups.flatMap(group => group.ids) : ids,
      groups,
      keywordReview: !!groups && message.keywordReview === true,
      rows,
      cols,
      cursor: 0,
      updated: 0,
      skipped: 0,
      error: '',
      inFlight: false,
      tabId: null,
      batch: null,
      failures: 0,
      retryAt: 0
    }
    await rememberAutorunToken(next.runId, message.token)
    if (message.batchId) await adoptAutorunBatch(next, message.batchId, message.conversationUrl)
    await saveAutorun(next)
    if (next.status === 'preparing' || next.status === 'waiting') wakeAutorun()
    return next
  }

  if (!AUTORUN_ACTIVE.has(run?.status)) return run
  if (message.runId && message.runId !== run.runId) throw new Error('自动选品任务已更换，请刷新进度')
  if (message.type === 'RGT_AUTORUN_FOCUS') {
    const tab = run.tabId == null ? null : await chrome.tabs.get(run.tabId).catch(() => null)
    if (!tab || !await ownsAutorunTab(run, tab)) throw new Error('当前任务的 ChatGPT 标签页还未就绪')
    await chrome.tabs.update(tab.id, { active: true })
    if (tab.windowId != null) await chrome.windows.update(tab.windowId, { focused: true })
    return run
  }
  if (message.type === 'RGT_AUTORUN_PAUSE') {
    run.status = 'paused'
    run.error = ''
    run.inFlight = !!run.batch?.submissionState
    return saveAutorun(run)
  }
  if (message.type === 'RGT_AUTORUN_RESUME') {
    await rememberAutorunToken(run.runId, message.token)
    if (run.status !== 'paused') return run
    run.status = run.batch?.dispatchedAt ? 'waiting' : 'preparing'
    run.inFlight = !!run.batch?.dispatchedAt
    // 允许再次完整挂图发送（attach_failed 暂停后需清 recovered）
    if (run.batch) run.batch.recovered = false
    if (run.batch?.dispatchedAt) {
      if (run.batch.submissionState && !run.batch.conversationUrl && run.tabId == null) {
        throw new Error('本组已有发送记录。请粘贴原对话的 JSON 回写，避免重复发送。')
      }
      resetAutorunDeadline(run.batch)
      if (run.batch.submissionState) {
        setAutorunProgress(run.batch, 'recovering', '正在接回本组原对话')
      } else {
        setAutorunProgress(run.batch, 'preparing', '正在重新挂图并发送')
      }
    }
    run.failures = 0
    run.retryAt = 0
    run.error = ''
    await saveAutorun(run)
    wakeAutorun()
    return run
  }
  if (message.type === 'RGT_AUTORUN_STOP') {
    run.status = 'stopped'
    run.inFlight = false
    run.error = ''
    autorunTaskCache = null
    return saveAutorun(run)
  }
  if (message.type === 'RGT_AUTORUN_APPLY') {
    if (!message.batchId || message.batchId !== run.batch?.batchId) {
      throw new Error('回写批次与自动选品当前组不一致')
    }
    await rememberAutorunToken(run.runId, message.token)
    await applyAutorunResult(run, { batchId: message.batchId, items: message.items })
    return run
  }
  return run
}

function resetAutorunDeadline(batch) {
  const now = Date.now()
  batch.deadline = now + AUTORUN_WAIT_MS
  batch.hardDeadline = now + AUTORUN_MAX_WAIT_MS
}

async function adoptAutorunBatch(run, batchId, oldConversation) {
  if (!/^CS-[A-Z0-9]{12}$/.test(batchId)) throw new Error('旧批次编号无效')
  const conversationUrl = normalizeConversationUrl(oldConversation)
  if (oldConversation && !conversationUrl) throw new Error('请填写 ChatGPT 原对话链接')
  const matrix = await autorunRequest(run, '/api/candidate-data/selection/matrix/' + batchId)
  const ids = run.ids.slice(0, run.rows * run.cols)
  const expectedIds = (matrix?.groups || []).flatMap(group => group.cells || []).map(cell => cell.id)
  if (matrix?.batchId !== batchId || !expectedIds.length ||
      new Set(expectedIds).size !== expectedIds.length || expectedIds.some(id => !ids.includes(id))) {
    throw new Error('旧批次与剩余候选不一致，请核对当前组')
  }
  if (matrix.applied) {
    run.cursor = ids.length
    run.updated = expectedIds.length
    run.skipped = ids.length - expectedIds.length
    if (run.cursor === run.ids.length) run.status = 'completed'
    return
  }
  const now = Date.now()
  run.batch = { batchId, expectedIds, ...autorunMatrixProtocol(matrix), size: ids.length, createdAt: now, dispatchedAt: now,
    submissionState: 'attempted', conversationUrl }
  resetAutorunDeadline(run.batch)
  run.status = conversationUrl ? 'waiting' : 'paused'
  run.inFlight = !!conversationUrl
  if (!conversationUrl) run.error = '旧批次已保留。请粘贴 ChatGPT 原对话的 JSON 回写。'
}

async function rememberAutorunToken(runId, token) {
  if (typeof token !== 'string' || !token) return
  await chrome.storage.session.set({ [AUTORUN_TOKEN_KEY]: { runId, token } })
}

async function autorunCredentials(run) {
  const { apiBase } = await getConfig()
  const storage = await chrome.storage.session.get(AUTORUN_TOKEN_KEY)
  const auth = storage[AUTORUN_TOKEN_KEY]
  const origin = new URL(apiBase)
  if (!['localhost', '127.0.0.1'].includes(origin.hostname) || origin.port !== '8080') {
    throw new Error('请在 RGT 扩展中将后端地址配置为本地 8080 端口')
  }
  return { apiBase, pageToken: auth?.runId === run.runId ? auth.token : '' }
}

async function autorunRequest(run, path, { method = 'GET', body, timeout = 15000 } = {}) {
  const { apiBase, pageToken } = await autorunCredentials(run)
  async function request(token) {
    try {
      return await fetch(apiBase + path, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(timeout)
      })
    } catch {
      const error = new Error('连接 RGT 后端失败或请求超时')
      error.retryable = true
      throw error
    }
  }
  // An expired user session pauses the run so it can be resumed by the signed-in user.
  const resp = await request(pageToken || await ensureToken(false))
  if (resp.status === 401 || resp.status === 403) {
    if (!pageToken) {
      const token = await ensureToken(true)
      return parseAutorunResponse(await request(token))
    }
    throw new Error('RGT 登录已失效。请重新登录候选数据页后点「继续自动选品」。')
  }
  return parseAutorunResponse(resp)
}

async function parseAutorunResponse(resp) {
  if (resp.ok && resp.headers.get('content-type')?.startsWith('image/png')) return resp
  const body = await resp.json().catch(() => ({}))
  if (!resp.ok || body.success !== true) {
    const error = new Error(body.message || `RGT 后端请求失败（HTTP ${resp.status}）`)
    error.retryable = resp.status >= 500
    throw error
  }
  return body.data
}

async function runAutorunTick() {
  if (autorunTickRunning) {
    autorunTickQueued = true
    return
  }
  autorunTickRunning = true
  try {
    const run = await readAutorun()
    if (!AUTORUN_ACTIVE.has(run?.status) ||
        (run.status === 'paused' && !run.inFlight && !(run.batch?.pendingResult && run.retryAt))) return
    if (run.retryAt > Date.now()) {
      wakeAutorun(run.retryAt - Date.now())
      return
    }
    try {
      if (run.status === 'preparing') {
        if (run.review?.phase === 'commit') await commitKeywordBatch(run)
        else if (!run.batch) await generateAutorunMatrix(run)
        else await dispatchAutorunMatrix(run)
      } else if (run.batch) {
        await reconcileAutorunMatrix(run)
      }
    } catch (error) {
      await handleAutorunTickError(run, error)
    }
  } finally {
    autorunTickRunning = false
    if (autorunTickQueued) {
      autorunTickQueued = false
      wakeAutorun()
    }
  }
}

function sameAutorunPosition(current, previous) {
  return current?.runId === previous.runId && current.cursor === previous.cursor &&
    current.batch?.batchId === previous.batch?.batchId
}

// The matrix must account for every requested candidate, in order. A silent
// omission is not a skip: only the backend's explicit skippedIds is accepted.
function validateAutorunMatrix(matrix, ids) {
  const groups = matrix?.groups
  const skipped = matrix?.skippedIds || []
  if (!Array.isArray(groups) || !Array.isArray(skipped) || groups.length > 1 ||
      groups.some(group => !Array.isArray(group.cells) || !group.cells.length)) {
    throw new Error('矩阵分组格式有误，已暂停当前组')
  }
  const cells = groups.flatMap(group => group.cells)
  const expected = cells.map(cell => cell?.id)
  const accounted = [...expected, ...skipped]
  if (accounted.length !== ids.length || new Set(accounted).size !== ids.length ||
      accounted.some(id => !ids.includes(id)) ||
      expected.some((id, i) => id !== ids.filter(x => !skipped.includes(x))[i])) {
    throw new Error('矩阵存在漏项、重复或顺序错位，已暂停当前组')
  }
  if (expected.length && (!/^CS-[A-Z0-9]{12}$/.test(matrix.batchId || '') || !matrix.prompt)) {
    throw new Error('矩阵批次或提示词有误，已暂停当前组')
  }
  return expected
}

function autorunMatrixProtocol(matrix) {
  return {
    requirePosition: matrix.prompt?.includes('RGT_SELECTION_V2') === true,
    missingImageIds: (matrix.groups || []).flatMap(group => group.cells || [])
      .filter(cell => cell.missingImage === true).map(cell => cell.id)
  }
}

function validateAutorunPng(buf) {
  const bytes = new Uint8Array(buf)
  const signature = [137, 80, 78, 71, 13, 10, 26, 10]
  if (bytes.length < 33 || signature.some((byte,i) => bytes[i] !== byte) ||
      bytes[12] !== 73 || bytes[13] !== 72 || bytes[14] !== 68 || bytes[15] !== 82) {
    throw new Error('矩阵文件不是有效 PNG，未发送')
  }
  const header = new DataView(buf)
  const width = header.getUint32(16), height = header.getUint32(20)
  if (!width || !height || width * height > 50000000 || bytes.length > 20 * 1024 * 1024) {
    throw new Error('矩阵尺寸或文件大小异常，未发送')
  }
}

async function generateAutorunMatrix(run) {
  const plan = autorunKeywordPlan(run)
  const comparing = run.review?.phase === 'compare'
  const ids = comparing ? comparisonIds(run.review) : run.ids.slice(run.cursor, run.cursor + plan.nextSize)
  const result = await autorunRequest(run, '/api/candidate-data/selection/matrix', {
    method: 'POST', body: { candidateIds: ids, rows: comparing ? 3 : run.rows, cols: comparing ? 6 : run.cols }, timeout: 65000
  })
  const expectedIds = validateAutorunMatrix(result, ids)
  await autorunSerial(async () => {
    const current = await readAutorun()
    if (!sameAutorunPosition(current, run) || !AUTORUN_ACTIVE.has(current.status)) return
    const group = plan.keywordGroups.find(g => g.processed < g.total)
    if (!current.review && current.keywordReview && group?.matrices > 1) {
      current.review = { keyword: plan.keyword, end: run.cursor + group.total - group.processed,
        phase: 'collect', batches: [], commitIndex: 0 }
    }
    if (comparing && expectedIds.length !== ids.length) throw new Error('复核商品已被删除，请重新开始本关键词任务')
    current.failures = 0
    current.retryAt = 0
    if (expectedIds.length) {
      current.batch = {
        batchId: result.batchId,
        expectedIds,
        ...autorunMatrixProtocol(result),
        size: ids.length,
        createdAt: Date.now(),
        dispatchedAt: 0,
        submissionState: '',
        deadline: 0
      }
    } else {
      current.cursor += ids.length
      current.skipped += ids.length
      if (current.review && current.cursor === current.review.end) planKeywordComparisons(current)
      if (!current.review && current.cursor === current.ids.length) current.status = 'completed'
    }
    await saveAutorun(current)
    if (current.status === 'preparing') wakeAutorun()
  })
}

async function loadAutorunTask(run, matrix) {
  const batch = run.batch
  if (autorunTaskCache?.batchId === batch.batchId && autorunTaskCache.createdAt === batch.createdAt) {
    return { ...autorunTaskCache, tabId: run.tabId, submissionState: batch.submissionState }
  }
  matrix ||= await autorunRequest(run, '/api/candidate-data/selection/matrix/' + batch.batchId)
  const imageUrls = (matrix?.groups || []).map(group => group.imageUrl)
  const restoredIds = (matrix?.groups || []).flatMap(group => group.cells || []).map(cell => cell.id)
  if (matrix?.batchId !== batch.batchId || !matrix.prompt || imageUrls.length !== 1 ||
      restoredIds.length !== batch.expectedIds.length ||
      restoredIds.some((id, i) => id !== batch.expectedIds[i])) {
    throw new Error('恢复的矩阵与本组 ID 不一致，未发送')
  }
  const images = await Promise.all(imageUrls.map(async (path, index) => {
    const prefix = '/api/candidate-data/selection/files/' + batch.batchId + '/'
    if (!path?.startsWith(prefix) || !/^group-\d+\.png$/.test(path.slice(prefix.length))) {
      throw new Error('矩阵 PNG 地址无效')
    }
    const resp = await autorunRequest(run, path)
    if (!resp?.arrayBuffer) throw new Error('矩阵 PNG 下载失败')
    const buf = await resp.arrayBuffer()
    validateAutorunPng(buf)
    return {
      name: `${batch.batchId}-group-${index + 1}.png`,
      mime: 'image/png',
      dataUrl: 'data:image/png;base64,' + arrayBufferToBase64(buf)
    }
  }))
  autorunTaskCache = {
    runId: run.runId,
    batchId: batch.batchId,
    createdAt: batch.createdAt,
    prompt: (run.review?.phase === 'compare' ? '同一搜索词整组同款复核：逐格比较本图的候选。对结构、用途、配件一致的同款只保留一个合格款，优先适合无品牌铺货、中国直发且图片清楚的一款；同等条件选较小 RG-ID。重复款评 DISQUALIFIED，备注写保留的 RG-ID。只有疑似相同则标 CONDITIONAL，不依据相似背景判重复。按本批顺序和格式返回所有格。\n' : '') + ((run.review?.keyword || autorunKeywordPlan(run).keyword) ? `当前搜索关键词：${run.review?.keyword || autorunKeywordPlan(run).keyword}。\n` : '') + matrix.prompt,
    images,
    expectedIds: batch.expectedIds,
    ...autorunMatrixProtocol(matrix),
    expectedCount: batch.expectedIds.length,
    autorun: true
  }
  return { ...autorunTaskCache, tabId: run.tabId, submissionState: batch.submissionState }
}

function autorunChatUrl(batchId) {
  return 'https://chatgpt.com/?rgt_new=' + encodeURIComponent(batchId)
}

async function dispatchAutorunMatrix(run) {
  await loadAutorunTask(run)
  const dispatched = await autorunSerial(async () => {
    const current = await readAutorun()
    if (!sameAutorunPosition(current, run) || current.status !== 'preparing') return null
    if (current.tabId != null) {
      const tab = await chrome.tabs.get(current.tabId).catch(() => null)
      if (!isSelectionTab({ tab }, current.tabId) || !await ownsAutorunTab(current, tab)) current.tabId = null
    }
    if (current.tabId == null) {
      const tab = await chrome.tabs.create({ url: 'about:blank', active: false })
      current.tabId = tab.id
      await rememberAutorunTab(current)
    }

    const sharedUrl = normalizeConversationUrl(current.sharedConversationUrl || '')
    const groupsInChat = Number(current.groupsInSharedChat) || 0
    let tab = await chrome.tabs.get(current.tabId).catch(() => null)
    const tabOnShared =
      !!sharedUrl && !!tab && normalizeConversationUrl(tab.url || tab.pendingUrl || '') === sharedUrl
    // 同窗：已有 /c/... 且本窗未满 SHARED_CHAT_GROUP_LIMIT 组且标签仍可用
    const reuseChat = !!sharedUrl && groupsInChat > 0 && groupsInChat < SHARED_CHAT_GROUP_LIMIT &&
      current.tabId != null && (tabOnShared || (tab && await ownsAutorunTab(current, tab)))

    current.status = 'waiting'
    current.inFlight = true
    current.batch.dispatchedAt = Date.now()
    current.batch.forceResent = false
    resetAutorunDeadline(current.batch)
    current.failures = 0
    current.retryAt = 0

    if (reuseChat) {
      setAutorunProgress(current.batch, 'preparing', `同窗续聊第 ${groupsInChat + 1}/${SHARED_CHAT_GROUP_LIMIT} 组`)
      current.groupsInSharedChat = groupsInChat + 1
      await saveAutorun(current)
      if (tabOnShared) {
        await chrome.tabs.update(current.tabId, { active: true })
      } else {
        await chrome.tabs.update(current.tabId, { url: sharedUrl, active: true })
      }
      console.info(
        `[RGT] autorun dispatch reuseChat=Y groups=${current.groupsInSharedChat}/${SHARED_CHAT_GROUP_LIMIT} batch=${current.batch.batchId}`
      )
      return { run: current, reuseChat: true, navigated: !tabOnShared }
    }

    // 新开对话（第 1 组或满额后）
    current.sharedConversationUrl = ''
    current.groupsInSharedChat = 1
    setAutorunProgress(current.batch, 'preparing', '正在打开 ChatGPT 新对话')
    await saveAutorun(current)
    await chrome.tabs.update(current.tabId, { url: autorunChatUrl(current.batch.batchId), active: true })
    console.info(
      `[RGT] autorun dispatch reuseChat=N groups=1/${SHARED_CHAT_GROUP_LIMIT} batch=${current.batch.batchId}`
    )
    return { run: current, reuseChat: false, navigated: true }
  })
  if (dispatched) {
    try {
      const quick = !!dispatched.reuseChat && !dispatched.navigated
      await pingSelectionFill(dispatched.run.tabId, quick, dispatched.run.batch)
    } catch (error) {
      await handleAutorunTickError(dispatched.run, error)
    }
  }
}

async function reconcileAutorunMatrix(run) {
  const batch = run.batch
  const matrix = await autorunRequest(run, '/api/candidate-data/selection/matrix/' + batch.batchId)
  if (matrix?.applied && run.review) throw new Error('暂选批次已在其他入口回写，请核查后重新开始该关键词任务')
  if (matrix?.applied) {
    await autorunSerial(async () => {
      const current = await readAutorun()
      if (sameAutorunPosition(current, run) && AUTORUN_ACTIVE.has(current.status)) {
        await completeAutorunGroup(current, batch.expectedIds.length)
      }
    })
    return
  }
  if (batch.pendingResult) {
    await autorunSerial(async () => {
      const current = await readAutorun()
      if (!sameAutorunPosition(current, run) || !AUTORUN_ACTIVE.has(current.status) ||
          !current.batch.pendingResult) return
      await savePendingAutorunResult(current)
    })
    return
  }
  if (batch.reconcilePending) {
    await autorunSerial(async () => {
      const current = await readAutorun()
      if (!sameAutorunPosition(current, run) || !AUTORUN_ACTIVE.has(current.status)) return
      current.batch.reconcilePending = false
      await pauseAutorun(current, current.error || '未确认本组回写，请检查 ChatGPT 回复后继续')
    })
    return
  }
  if (Date.now() > batch.deadline) {
    const error = new Error('等待本组回复超时。请检查 ChatGPT 回复，可继续等待或粘贴结果手动回写。')
    error.expired = true
    throw error
  }
  const tab = run.tabId == null ? null : await chrome.tabs.get(run.tabId).catch(() => null)
  if (run.status === 'waiting' && batch.conversationUrl &&
      (!isSelectionTab({ tab }, run.tabId) || !await ownsAutorunTab(run, tab) ||
       normalizeConversationUrl(tab.pendingUrl || tab.url) !== batch.conversationUrl)) {
    if (tab?.pendingUrl && normalizeConversationUrl(tab.pendingUrl) === batch.conversationUrl) return
    if (tab && await ownsAutorunTab(run, tab) && !isSelectionTab({ tab }, run.tabId) &&
        batch.reopenAttemptAt && Date.now() - batch.reopenAttemptAt < 60000) {
      throw new Error('请在选品标签页完成 ChatGPT 登录，再点「继续自动选品」。')
    }
    await reopenAutorunConversation(run)
    return
  }
  if (tab?.url === 'about:blank' && !tab.pendingUrl && !batch.submissionState && run.status === 'waiting') {
    await autorunSerial(async () => {
      const current = await readAutorun()
      if (sameAutorunPosition(current, run) && current.status === 'waiting' &&
          !current.batch.submissionState && await ownsAutorunTab(current, tab)) {
        await chrome.tabs.update(current.tabId, { url: autorunChatUrl(batch.batchId) })
      } else if (sameAutorunPosition(current, run) && current.status === 'waiting' && !current.batch.submissionState) {
        current.tabId = null
        current.status = 'preparing'
        current.inFlight = false
        current.batch.dispatchedAt = 0
        await saveAutorun(current)
        wakeAutorun()
      }
    })
    return
  }
  if (tab?.pendingUrl && !isSelectionTab({ tab }, run.tabId)) return
  if ((!tab || (isSelectionTab({ tab }, run.tabId) && !await ownsAutorunTab(run, tab))) &&
      !batch.submissionState && run.status === 'waiting') {
    await autorunSerial(async () => {
      const current = await readAutorun()
      if (!sameAutorunPosition(current, run) || current.status !== 'waiting' || current.batch.submissionState) return
      current.tabId = null
      current.status = 'preparing'
      current.inFlight = false
      current.batch.dispatchedAt = 0
      await saveAutorun(current)
      wakeAutorun()
    })
    return
  }
  if (!isSelectionTab({ tab }, run.tabId)) {
    throw new Error(tab && !batch.submissionState
      ? '请在扩展打开的标签页完成 ChatGPT 登录，回到 ChatGPT 后点「继续自动选品」。'
      : '当前选品标签页不可用。请从 ChatGPT 历史记录恢复本组结果后手动回写。')
  }
  if (!await ownsAutorunTab(run, tab)) {
    throw new Error('无法确认恢复的 ChatGPT 对话。请从历史记录核对本组后手动回写。')
  }
  if (run.status === 'paused') return
  await loadAutorunTask(run, matrix)
  const resp = await chrome.tabs.sendMessage(run.tabId, {
    type: 'RGT_SELECTION_PING', batchId: batch.batchId, createdAt: batch.createdAt
  }).catch(() => null)
  if (resp?.blocked) throw new Error('ChatGPT 页面需要登录或人工处理，完成后可继续本组。')
  if (resp && !resp.running) await pingSelectionFill(run.tabId, true, batch)
  if (run.failures || run.retryAt || run.error) {
    await autorunSerial(async () => {
      const current = await readAutorun()
      if (!sameAutorunPosition(current, run) || current.status !== 'waiting') return
      current.failures = 0
      current.retryAt = 0
      current.error = ''
      await saveAutorun(current)
    })
  }
}

async function reopenAutorunConversation(run) {
  const current = await autorunSerial(async () => {
    const active = await readAutorun()
    if (!sameAutorunPosition(active, run) || active.status !== 'waiting') return null
    const tab = active.tabId == null ? null : await chrome.tabs.get(active.tabId).catch(() => null)
    if (!tab || !await ownsAutorunTab(active, tab)) {
      const created = await chrome.tabs.create({ url: 'about:blank', active: false })
      active.tabId = created.id
      await rememberAutorunTab(active)
    }
    active.batch.reopenAttemptAt = Date.now()
    await saveAutorun(active)
    await chrome.tabs.update(active.tabId, { url: active.batch.conversationUrl })
    return active
  })
  if (current) await pingSelectionFill(current.tabId, false, current.batch)
}

function recoverAutorunTab(message, sender) {
  return autorunSerial(async () => {
    const run = await readAutorun()
    if (!AUTORUN_ACTIVE.has(run?.status)) return { ok: false, error: '当前没有自动选品任务' }
    if (run.status !== 'waiting' || !await matchesAutorunTask(run, sender, message.batchId, message.createdAt) ||
        run.batch.submissionState || run.batch.recovered) {
      return { ok: false, error: '本组需在 RGT 候选数据页检查后继续' }
    }
    run.batch.recovered = true
    const sharedUrl = normalizeConversationUrl(run.sharedConversationUrl || '')
    const groupsInChat = Number(run.groupsInSharedChat) || 0
    const reuseShared = !!sharedUrl && groupsInChat > 0 && groupsInChat < SHARED_CHAT_GROUP_LIMIT
    const targetUrl = reuseShared ? sharedUrl : autorunChatUrl(run.batch.batchId)
    if (!reuseShared) {
      run.sharedConversationUrl = ''
      run.groupsInSharedChat = 0
    }
    await saveAutorun(run)
    await chrome.tabs.update(run.tabId, { url: targetUrl })
    wakeAutorun()
    return { ok: true, recovered: true, reuseChat: reuseShared }
  })
}

async function handleAutorunTickError(previous, error) {
  await autorunSerial(async () => {
    const run = await readAutorun()
    if (!sameAutorunPosition(run, previous) || !AUTORUN_ACTIVE.has(run.status)) return
    if (run.status === 'paused' && !run.inFlight) return
    if (error.expired && run.batch?.deadline > Date.now()) return
    const msg = String(error?.message || '')
    // 网络不可达不重试空转，立刻暂停当前组
    if (/网络不可达|ERR_CONNECTION_|chrome-error|代理\/VPN/i.test(msg)) {
      console.info('[RGT] autorun pause network_unreachable', msg)
      await pauseAutorun(run, msg || 'ChatGPT 网络不可达，请检查代理/VPN 后继续选品')
      return
    }
    if (error.retryable && run.failures < AUTORUN_RETRY_MS.length) {
      const delay = AUTORUN_RETRY_MS[run.failures++]
      run.retryAt = Date.now() + delay
      run.error = msg + '，将在短暂等待后重试'
      await saveAutorun(run)
      wakeAutorun(delay)
      return
    }
    await pauseAutorun(run, msg || '自动选品遇到异常，请检查当前组')
  })
}

async function pauseAutorun(run, error) {
  run.status = 'paused'
  run.error = error
  run.retryAt = 0
  run.inFlight = false
  return saveAutorun(run)
}

// Keep provisional grades local until every surviving cross-matrix pair has
// appeared together. Store original batch IDs for restart-safe final writes.
function planKeywordComparisons(run) {
  const review = run.review
  const sources = review.batches.map(batch => batch.items.filter(i => i.grade === 'QUALIFIED').map(i => i.id))
    .filter(ids => ids.length)
  const all = sources.flat()
  const capacity = 18
  review.blocks = []
  review.left = 0
  review.right = 1
  if (sources.length < 2) {
    review.phase = 'commit'
    return
  }
  if (all.length <= capacity) {
    review.blocks = [sources[0], sources.slice(1).flat()]
  } else {
    // Two half-matrices always fit together. Block indices never shift when
    // an item loses, so later rounds cannot omit a pair of surviving items.
    const half = Math.max(1, Math.floor(capacity / 2))
    for (let i = 0; i < all.length; i += half) review.blocks.push(all.slice(i, i + half))
  }
  review.phase = 'compare'
}

function comparisonIds(review) {
  return [...review.blocks[review.left], ...review.blocks[review.right]]
}

function advanceComparison(review, removed) {
  review.blocks = review.blocks.map(block => block.filter(id => !removed.has(id)))
  do {
    review.right++
    if (review.right >= review.blocks.length) {
      review.left++
      review.right = review.left + 1
    }
    if (review.right >= review.blocks.length) {
      review.phase = 'commit'
      return
    }
  } while (!review.blocks[review.left].length || !review.blocks[review.right].length)
}

async function stageKeywordResult(run, payload) {
  const review = run.review
  if (review.phase === 'collect') {
    review.batches.push({ batchId: payload.batchId, items: payload.items })
    run.cursor += run.batch.size
    run.skipped += run.batch.size - payload.items.length
    if (run.cursor === review.end) planKeywordComparisons(run)
  } else {
    const changes = new Map(payload.items.filter(item => item.grade !== 'QUALIFIED').map(item => [item.id, item]))
    for (const batch of review.batches) {
      for (const item of batch.items) {
        const change = changes.get(item.id)
        if (change) {
          item.grade = change.grade
          item.note = change.note
        }
      }
    }
    advanceComparison(review, new Set(changes.keys()))
  }
  run.batch = null
  run.inFlight = false
  run.failures = 0
  run.retryAt = 0
  run.error = ''
  autorunTaskCache = null
  if (run.status !== 'paused') run.status = 'preparing'
  await saveAutorun(run)
  if (run.status === 'preparing') wakeAutorun()
}

async function commitKeywordBatch(previous) {
  await autorunSerial(async () => {
    const run = await readAutorun()
    if (!sameAutorunPosition(run, previous) || run.status !== 'preparing' || run.review?.phase !== 'commit') return
    const review = run.review
    const batch = review.batches[review.commitIndex]
    if (batch) {
      const data = await autorunRequest(run, '/api/candidate-data/selection/apply', {
        method: 'POST', body: { batchId: batch.batchId, items: batch.items.map(({id, grade, note}) => ({id, grade, note})) }
      })
      if (data?.batchId !== batch.batchId || data.updated !== batch.items.length) throw new Error('整组回写未得到确认')
      run.updated += data.updated
      review.commitIndex++
    }
    run.retryAt = 0
    run.failures = 0
    run.error = ''
    if (review.commitIndex >= review.batches.length) {
      run.review = null
      if (run.cursor === run.ids.length) run.status = 'completed'
    }
    await saveAutorun(run)
    if (run.status === 'preparing') wakeAutorun()
  })
}

async function completeAutorunGroup(run, updated) {
  run.cursor += run.batch.size
  run.updated += updated
  run.skipped += run.batch.size - run.batch.expectedIds.length
  run.batch = null
  run.inFlight = false
  run.failures = 0
  run.retryAt = 0
  run.error = ''
  autorunTaskCache = null
  if (run.cursor >= run.ids.length) run.status = 'completed'
  else if (run.status !== 'paused') run.status = 'preparing'
  await saveAutorun(run)
  if (run.status === 'preparing') wakeAutorun()
}

async function getAutorunTask(sender, observeOnly = false) {
  const run = await readAutorun()
  if (!AUTORUN_ACTIVE.has(run?.status)) return { task: null, paused: false }
  const readOnly = observeOnly && run.status === 'paused' && !!run.batch?.submissionState
  if ((!run.inFlight && !readOnly) || !await matchesAutorunTask(run, sender, run.batch?.batchId)) {
    return { task: null, paused: run.status === 'paused' }
  }
  try {
    const task = readOnly ? {
      runId: run.runId, batchId: run.batch.batchId, createdAt: run.batch.createdAt,
      expectedIds: run.batch.expectedIds, expectedCount: run.batch.expectedIds.length,
      requirePosition: run.batch.requirePosition, missingImageIds: run.batch.missingImageIds, observeOnly: true
    } : await loadAutorunTask(run)
    const current = await readAutorun()
    if (!sameAutorunPosition(current, run) || (!current.inFlight && !(readOnly && current.status === 'paused'))) {
      return { task: null, paused: true }
    }
    // A user pause lets the current response and its write finish.
    return { task: { ...task, submissionState: current.batch.submissionState }, paused: false }
  } catch {
    return { task: null, paused: run.status === 'paused' }
  }
}

async function matchesAutorunTask(run, sender, batchId, createdAt) {
  return !!run?.batch && batchId === run.batch.batchId && isSelectionTab(sender, run.tabId) &&
    (createdAt == null || Number(createdAt) === run.batch.createdAt) &&
    await ownsAutorunTab(run, { id: sender.tab.id, url: sender.url || sender.tab.url })
}

function claimAutorunSend(message, sender) {
  return autorunSerial(async () => {
    const run = await readAutorun()
    if (!await matchesAutorunTask(run, sender, message.batchId, message.createdAt) ||
        run.status !== 'waiting' || !run.inFlight) {
      const error = new Error('当前组已暂停或切换，无法发送')
      error.paused = run?.status === 'paused'
      throw error
    }
    if (run.batch.submissionState) throw new Error('本组已有发送记录，请等待或检查 ChatGPT 回复')
    // 同窗 /c/... 与 /?rgt_new= 均可：tab 归属已由 matchesAutorunTask / ownsAutorunTab 校验
    run.batch.submissionState = 'attempted'
    setAutorunProgress(run.batch, 'sending', '正在确认本组发送')
    await saveAutorun(run)
  })
}

function retryUnsentAutorun(message, sender) {
  return autorunSerial(async () => {
    const run = await readAutorun()
    if (!await matchesAutorunTask(run, sender, message.batchId, message.createdAt) ||
        message.runId !== run.runId) {
      throw new Error('本组已更换，请检查当前自动选品进度')
    }
    if (run.status !== 'waiting' || !run.inFlight || run.batch.submissionState !== 'attempted' ||
        run.batch.conversationUrl || run.batch.conversationId) {
      throw new Error('本组已有对话或发送状态已变化，不能作为未发送任务重试')
    }
    const proofMatches = message.draftMatches === true &&
      message.attachmentsMatch === true &&
      message.sendReady === true &&
      message.userTurn === false &&
      message.assistantTurn === false
    if (!proofMatches) throw new Error('未能确认草稿、附件和对话均安全，不能重试本组')

    run.batch.submissionState = ''
    run.batch.reconcilePending = false
    resetAutorunDeadline(run.batch)
    run.error = ''
    run.retryAt = 0
    run.failures = 0
    setAutorunProgress(run.batch, 'retrying', '已确认本组尚未发送，正在重新提交')
    await saveAutorun(run)
  })
}

function validateAutorunRatings(batch, items) {
  if (!Array.isArray(items) || items.length !== batch.expectedIds.length) {
    throw new Error('回复条数与当前矩阵不一致')
  }
  const ids = new Set(items.map(item => item?.id))
  if (ids.size !== batch.expectedIds.length || batch.expectedIds.some(id => !ids.has(id))) {
    throw new Error('回复有缺失、重复或不属于本组的候选 ID')
  }
  if (batch.requirePosition && items.some((item, i) =>
      item.index !== i + 1 || item.id !== batch.expectedIds[i] ||
      !['QUALIFIED', 'CONDITIONAL', 'DISQUALIFIED'].includes(item.grade) ||
      typeof item.note !== 'string' || !item.note.trim() || item.note.length > 500 ||
      (batch.missingImageIds?.includes(item.id) && item.grade !== 'CONDITIONAL'))) {
    throw new Error('评级序号、ID、备注或缺图状态不符合当前矩阵')
  }
}

async function applyAutorunResult(run, payload) {
  validateAutorunRatings(run.batch, payload.items)
  if (run.review) {
    await stageKeywordResult(run, payload)
    return { batchId: payload.batchId, staged: true, updated: 0 }
  }
  const data = await autorunRequest(run, '/api/candidate-data/selection/apply', {
    method: 'POST',
    body: { batchId: payload.batchId, items: payload.items.map(({ id, grade, note }) => ({ id, grade, note })) }
  })
  if (data?.batchId !== payload.batchId || data.updated !== run.batch.expectedIds.length) {
    const error = new Error('后台确认的批次号或保存条数不一致')
    error.retryable = true
    throw error
  }
  await completeAutorunGroup(run, data.updated)
  return data
}

async function savePendingAutorunResult(run) {
  try {
    const data = await applyAutorunResult(run, {
      batchId: run.batch.batchId,
      items: run.batch.pendingResult
    })
    return { data, paused: run.status === 'paused', completed: run.status === 'completed' }
  } catch (error) {
    if (error.retryable && (run.batch.writeAttempts || 0) < AUTORUN_RETRY_MS.length) {
      const delay = AUTORUN_RETRY_MS[run.batch.writeAttempts || 0]
      run.batch.writeAttempts = (run.batch.writeAttempts || 0) + 1
      run.retryAt = Date.now() + delay
      run.error = '后台暂未确认保存，已保留本组结果，稍后重试'
      await saveAutorun(run)
      wakeAutorun(delay)
      return { queued: true }
    }
    await pauseAutorun(run, error.message || '回写未成功，本组结果已保留')
    throw error
  }
}

function applyAutorunFromChatgpt(message, sender) {
  return autorunSerial(async () => {
    const run = await readAutorun()
    if (!AUTORUN_ACTIVE.has(run?.status)) throw new Error('当前没有可回写的自动选品任务')
    const payload = message.payload
    if (!await matchesAutorunTask(run, sender, payload?.batchId, payload?.createdAt ?? message.createdAt)) {
      throw new Error('回复不属于当前自动选品批次')
    }
    validateAutorunRatings(run.batch, payload.items)
    if (run.batch.pendingResult && run.retryAt > Date.now()) return { queued: true }
    run.batch.pendingResult = payload.items
    run.batch.writeAttempts = 0
    run.batch.reconcilePending = false
    run.retryAt = Date.now()
    setAutorunProgress(run.batch, 'applying', '本组结果已交给后台，正在保存', payload.items.length)
    await saveAutorun(run)
    return savePendingAutorunResult(run)
  })
}

function updateAutorunFromChatgpt(message, sender) {
  return autorunSerial(async () => {
    const run = await readAutorun()
    if (!AUTORUN_ACTIVE.has(run?.status)) return false
    if (!await matchesAutorunTask(run, sender, message.batchId, message.createdAt)) return false
    if (message.type === 'RGT_SELECTION_PROGRESS') {
      if (!run.inFlight || !AUTORUN_PHASES.has(message.phase) || Number(message.createdAt) !== run.batch.createdAt) return false
      const url = await reportedConversation(run, sender, message.conversationUrl)
      if (recordAutorunProgress(run, message, url)) await saveAutorun(run)
    } else if (message.type === 'RGT_SELECTION_SUBMITTED') {
      const next = message.uncertain ? 'attempted' : 'submitted'
      const conversationUrl = await reportedConversation(run, sender, message.conversationUrl) ||
        normalizeConversationUrl(sender.url || sender.tab.url)
      const conversation = conversationId(conversationUrl)
      const stateChanged = run.batch.submissionState !== next && run.batch.submissionState !== 'submitted'
      let changed = stateChanged
      if (conversation && !run.batch.conversationId) {
        run.batch.conversationId = conversation
        run.batch.conversationUrl = conversationUrl
        changed = true
      }
      if (conversationUrl) changed = rememberSharedConversation(run, conversationUrl) || changed
      if (stateChanged) run.batch.submissionState = next
      if (changed) await saveAutorun(run)
    } else if (message.type === 'RGT_SELECTION_WAIT_TIMEOUT') {
      const reason = String(message.reason || '')
      const code = String(message.code || '')
      const labels = {
        wait_reply_timeout: '等待 ChatGPT 回复超时',
        still_generating: 'ChatGPT 仍在分析，等待已达上限',
        empty_reply_early_fail: 'ChatGPT 尚未返回可用回复',
        apply_failed: '回写失败',
        unparsed_reply: 'ChatGPT 已回复，但尚未识别到本组评级'
      }
      const error = labels[code] || labels[reason] || reason || '本组尚未回写，请检查 ChatGPT 回复'
      const forceResendCodes = new Set(['still_generating', 'unparsed_reply', 'wait_reply_timeout'])
      const canForceResend = forceResendCodes.has(code) && !!message.refreshed && !run.batch.forceResent &&
        !run.batch.reconcilePending && run.status === 'waiting' && run.tabId != null

      if (canForceResend) {
        run.sharedConversationUrl = ''
        run.groupsInSharedChat = 0
        run.batch.forceResent = true
        run.batch.submissionState = ''
        run.batch.conversationUrl = ''
        run.batch.conversationId = ''
        run.batch.recovered = false
        run.batch.reconcilePending = false
        run.batch.pendingResult = null
        resetAutorunDeadline(run.batch)
        run.error = ''
        run.failures = 0
        run.retryAt = 0
        run.inFlight = true
        setAutorunProgress(run.batch, 'preparing', '等待过久，正在新开对话重发本组')
        await saveAutorun(run)
        const tabId = run.tabId
        const batch = run.batch
        chrome.tabs.update(tabId, { url: autorunChatUrl(batch.batchId), active: true })
          .then(function () { return pingSelectionFill(tabId, false, batch) })
          .catch(function (err) {
            autorunSerial(async function () {
              const current = await readAutorun()
              if (!sameAutorunPosition(current, run) || !AUTORUN_ACTIVE.has(current.status)) return
              await pauseAutorun(
                current,
                (err && err.message) || '新开对话重发失败，请检查 ChatGPT 后继续'
              )
            }).catch(function () {})
          })
        return true
      }

      if (run.batch.forceResent && forceResendCodes.has(code)) {
        const forcedError = '已刷新并新开对话仍未完成，请核对 ChatGPT 后继续'
        if (run.batch.reconcilePending) {
          run.error = forcedError
          await saveAutorun(run)
          wakeAutorun()
        } else {
          await pauseAutorun(run, forcedError)
        }
        return true
      }

      if (run.batch.reconcilePending) {
        run.error = error
        await saveAutorun(run)
        wakeAutorun()
      } else {
        await pauseAutorun(run, error)
      }
    }
    return true
  })
}

function setAutorunProgress(batch, phase, message, parsedCount = 0) {
  const at = Date.now()
  const previous = batch.progress
  batch.progress = { phase, message, parsedCount, at }
  if (previous?.phase !== phase || previous?.message !== message && previous?.parsedCount !== parsedCount) {
    batch.phaseHistory = [...(batch.phaseHistory || []).slice(-7), { phase, message, at }]
  }
}

async function reportedConversation(run, sender, candidateUrl) {
  const url = normalizeConversationUrl(candidateUrl)
  if (!url || run.batch.conversationUrl || !run.batch.submissionState) return ''
  if (url === normalizeConversationUrl(sender.url) || url === normalizeConversationUrl(sender.tab?.url)) return url
  // In a SPA, sender.url can refer to the pre-navigation document URL.
  const tab = await chrome.tabs.get(run.tabId).catch(() => null)
  return url === normalizeConversationUrl(tab?.url) ? url : ''
}

function recordAutorunProgress(run, progress, url) {
  const batch = run.batch
  const previous = batch.progress
  const now = Date.now()
  const parsedCount = Number.isSafeInteger(progress.parsedCount)
    ? Math.min(batch.expectedIds.length, Math.max(0, progress.parsedCount)) : 0
  const message = typeof progress.message === 'string' ? progress.message.slice(0, 280).trim() : ''
  const learnedConversation = !batch.conversationUrl && batch.submissionState && url
  if (learnedConversation) batch.conversationUrl = url
  const learnedShared = !!(url && rememberSharedConversation(run, url))
  const phaseChanged = previous?.phase !== progress.phase
  const itemsChanged = parsedCount !== (previous?.parsedCount || 0)
  if (!learnedConversation && !learnedShared && !phaseChanged && !itemsChanged &&
      now - (previous?.at || 0) < AUTORUN_PROGRESS_MS) {
    return false
  }
  setAutorunProgress(batch, progress.phase, message, parsedCount)
  const moving = learnedConversation || parsedCount > (previous?.parsedCount || 0) ||
    progress.phase === 'generating' || (phaseChanged && ['uploading', 'sending', 'applying'].includes(progress.phase))
  if (moving && batch.deadline) {
    const cap = batch.hardDeadline || batch.dispatchedAt + AUTORUN_MAX_WAIT_MS
    batch.deadline = Math.min(cap, Math.max(batch.deadline, now + 3 * 60 * 1000))
  }
  return true
}
