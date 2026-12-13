import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'

const source = readFileSync(new URL('../browser-extension/background.js', import.meta.url), 'utf8')
  .replace("importScripts('selection-autorun.js')", '')
  .replace("importScripts('amazon-markets.js')", () => readFileSync(new URL('../browser-extension/amazon-markets.js', import.meta.url), 'utf8'))
  // This harness exercises Amazon queue messages, not unrelated background pollers.
  .replace(/^(?:startImageSearchPolling|startAmazonKeywordJobPolling|initializeAutorun)\(\)\s*$/gm, '')
  .replace(/^  (?:startImageSearchPolling|startAmazonKeywordJobPolling)\(\)\s*$/gm, '')
const storageKey = 'rgtAmazonSearchBatch'
const alarmName = 'rgt-amazon-keyword-batch'
const page = { url: 'http://localhost:5173/crawl', tab: { id: 1, windowId: 7 } }
const immediate = () => new Promise(resolve => setImmediate(resolve))

function createEvent() {
  let listener
  return {
    addListener(fn) { listener = fn },
    emit(...args) { return listener?.(...args) }
  }
}

function createHarness() {
  let time = Date.now()
  class TestDate extends Date {
    static now() { return time }
  }

  const values = {}
  const tabs = new Map([[1, { id: 1, windowId: 7, url: page.url }]])
  const alarms = new Set()
  const sent = []
  let nextTabId = 2
  let maximumAmazonTabs = 0
  let events

  function installWorker() {
    events = Object.fromEntries(
      ['onMessage', 'onMessageExternal', 'onInstalled', 'onStartup', 'onRemoved', 'onAlarm']
        .map(name => [name, createEvent()])
    )
    const chrome = {
      runtime: events,
      alarms: {
        onAlarm: events.onAlarm,
        async create(name) { alarms.add(name) },
        async clear(name) { alarms.delete(name) }
      },
      storage: {
        local: {
          async get(keys) {
            return Object.fromEntries(keys.map(key => [key, structuredClone(values[key])]))
          },
          async set(entries) {
            await immediate()
            Object.assign(values, structuredClone(entries))
          }
        }
      },
      tabs: {
        onRemoved: events.onRemoved,
        async create(options) {
          const tab = { ...options, id: nextTabId++ }
          tabs.set(tab.id, tab)
          maximumAmazonTabs = Math.max(maximumAmazonTabs, tabs.size - 1)
          return { ...tab }
        },
        async get(tabId) {
          if (!tabs.has(tabId)) throw new Error('Missing tab')
          return { ...tabs.get(tabId) }
        },
        async update(tabId, changes) {
          if (!tabs.has(tabId)) throw new Error('Missing tab')
          Object.assign(tabs.get(tabId), changes)
        },
        async remove(tabId) {
          tabs.delete(tabId)
          events.onRemoved.emit(tabId)
        },
        async query() { return [] },
        async sendMessage(tabId, message) {
          sent.push({ tabId, ...structuredClone(message) })
          return { ok: true }
        }
      }
    }
    vm.runInNewContext(source, {
      chrome, URL, console, Date: TestDate, setInterval() {},
      AUTORUN_CONTROLS: new Set()
    })
  }

  function message(type, payload, sender = page, requestId, external = false) {
    return new Promise((resolve, reject) => {
      const event = events[external ? 'onMessageExternal' : 'onMessage']
      const handled = event.emit({
        type: `RGT_AMAZON_BATCH_${type}`, payload, requestId
      }, sender, resolve)
      if (handled !== true) reject(new Error(`Unhandled message ${type}`))
    })
  }

  async function until(read, description) {
    for (let attempt = 0; attempt < 2500; attempt++) {
      const value = read()
      if (value) return value
      await immediate()
    }
    assert.fail(`Timed out while waiting for ${description}`)
  }

  function senderFor(task) {
    return { tab: tabs.get(task.tabId), url: tabs.get(task.tabId)?.url }
  }

  function resultFor(task, result = {}) {
    return { batchId: values[storageKey].batchId, taskId: task.taskId, ...result }
  }

  async function ready(task) {
    const sender = senderFor(task)
    assert.equal((await message('TAB_READY', undefined, sender)).task.taskId, task.taskId)
    assert.equal((await message('READY', resultFor(task), sender)).ok, true)
  }

  async function complete(task) {
    await until(() => sent.some(item => item.payload?.taskId === task.taskId), 'foreground dispatch')
    const sender = senderFor(task)
    for (let pageNumber = 1; pageNumber <= 3; pageNumber++) {
      assert.equal((await message('PROGRESS', resultFor(task, {
        pagesDone: pageNumber,
        itemCount: pageNumber * 9
      }), sender)).ok, true)
    }
    assert.equal((await message('TASK_FINISHED', resultFor(task, {
      ok: true,
      itemCount: 27,
      ingestedCount: 27,
      sellerSpriteCount: 18
    }), sender)).ok, true)
  }

  return {
    alarms, complete, get events() { return events }, get maximumAmazonTabs() { return maximumAmazonTabs },
    message, page, ready, senderFor, sent, tabs, get values() { return values },
    async tickAlarm() { time += 65000; events.onAlarm.emit({ name: alarmName }) },
    installWorker, until
  }
}

test('serializes a 100-keyword batch, recovers after restart, and advances past failed pages', async () => {
  const harness = createHarness()
  harness.installWorker()
  const keywords = Array.from({ length: 100 }, (_, index) => `home product ${index + 1}`)

  const [internal, external] = await Promise.all([
    harness.message('START', { keywords, site: 'US', startPage: 1, endPage: 3 }, harness.page, 'same-request'),
    harness.message('START', { keywords }, harness.page, 'same-request', true)
  ])
  assert.equal(internal.schedulerVersion, 2)
  assert.equal(external.batch.batchId, internal.batch.batchId)
  assert.equal(internal.batch.tasks.length, 100)

  const batchId = internal.batch.batchId
  const currentBatch = () => harness.values[storageKey]
  await harness.until(() => currentBatch().tasks.filter(task => task.status === 'LOADING').length === 3
    && harness.tabs.get(currentBatch().tasks[2].tabId)?.url.startsWith('https:'), 'first three search tabs')

  const tasks = currentBatch().tasks.slice(1, 3)
  const unrelated = {
    url: 'https://www.amazon.com/s?k=home+product+2',
    tab: { id: 999 }
  }
  assert.equal((await harness.message('READY', {
    batchId: batchId, taskId: tasks[0].taskId
  }, unrelated)).ok, false)
  await Promise.all(tasks.map(task => harness.ready(task)))
  await harness.until(() => harness.sent.length > 0, 'first keyword dispatch')
  assert.deepEqual(
    [harness.sent[0].payload.keyword, harness.sent[0].payload.startPage, harness.sent[0].payload.endPage],
    ['home product 2', 1, 3]
  )

  harness.installWorker()
  assert.equal((await harness.message('STATUS')).batch.activeTaskId, tasks[0].taskId)
  const closed = currentBatch().tasks[2]
  harness.tabs.delete(closed.tabId)
  harness.events.onRemoved.emit(closed.tabId)
  await harness.tickAlarm()
  await harness.until(() => currentBatch().tasks[0].status === 'FAILED'
    && currentBatch().tasks[2].status === 'FAILED', 'timeout reconciliation')
  assert.match(currentBatch().tasks[0].error, /未就绪/)
  assert.match(currentBatch().tasks[2].error, /已关闭/)

  let attempts = 0
  while (currentBatch().status === 'RUNNING' && attempts++ < 300) {
    const loading = currentBatch().tasks.filter(task =>
      task.status === 'LOADING' && harness.tabs.get(task.tabId)?.url?.startsWith('https:')
    )
    if (loading.length) await Promise.all(loading.map(task => harness.ready(task)))
    const active = currentBatch().tasks.find(task => task.status === 'RUNNING')
    if (active) await harness.complete(active)
    else await immediate()
  }

  assert.equal(currentBatch().status, 'COMPLETED', JSON.stringify(currentBatch().tasks.map(task => [task.keyword, task.status, task.error])))
  assert.equal(currentBatch().tasks.filter(task => task.status === 'COMPLETED').length, 98)
  assert.equal(currentBatch().tasks.reduce((sum, task) => sum + (Number(task.pagesDone) || 0), 0), 294)
  assert.equal(currentBatch().tasks.reduce((sum, task) => sum + (Number(task.ingestedCount) || 0), 0), 2646)
  assert.equal(currentBatch().batchId, batchId)
  assert.equal(harness.maximumAmazonTabs, 3)
  await harness.until(() => !harness.alarms.has(alarmName) && harness.tabs.size === 1, 'tab cleanup')
})

test('attaches pending groups from the previously saved ten-keyword UI queue', async () => {
  const harness = createHarness()
  harness.installWorker()
  const initial = await harness.message('START', {
    keywords: ['coasters', 'trays'], site: 'US', startPage: 2, endPage: 3
  }, harness.page, 'legacy-start')

  const resumed = await harness.message('START', {
    resumeBatchId: initial.batch.batchId, keywords: ['COASTERS', 'holders']
  }, harness.page, 'legacy-resume')
  assert.equal(resumed.batch.tasks.length, 3)
  assert.deepEqual([resumed.batch.startPage, resumed.batch.endPage], [2, 3])

  const retried = await harness.message('START', {
    resumeBatchId: initial.batch.batchId, keywords: ['holders']
  }, harness.page, 'legacy-retry')
  assert.equal(retried.batch.tasks.length, 3)
  const blocked = await harness.message('START', { keywords: ['new keyword'] }, harness.page, 'blocked-start')
  assert.equal(blocked.ok, false)
  assert.match(blocked.error, /已有关键词批量任务正在运行/)
})

function jobPolling(initial, post) {
  const poll = source.slice(source.indexOf('async function pollAmazonKeywordBatchJobs()'),
    source.indexOf('async function launchAmazonBatchTask('))
  const state = { batch: initial, wakes: 0, post }
  vm.runInNewContext(`
    let amazonKeywordJobBusy = false
    const apiPost = state.post
    const queueAmazonBatchOperation = action => action()
    const getAmazonKeywordBatch = async () => structuredClone(state.batch)
    const saveAmazonKeywordBatch = async batch => { state.batch = structuredClone(batch) }
    const startAmazonKeywordBatch = async data => {
      const batch = { status:'RUNNING', serverJobId:data.serverJobId, batchId:'new', tasks:data.keywords.map(keyword=>({ keyword,status:'QUEUED' })) }
      await saveAmazonKeywordBatch(batch)
      return batch
    }
    const checkSchedule = async () => { state.wakes++ }
    ${poll}
    state.poll = pollAmazonKeywordBatchJobs
  `, { state, structuredClone, console:{ warn(){} } })
  return state
}

test('reports live keyword counts without tab details and retries an unacknowledged completion before claiming again', async () => {
  const posts = []
  let rejectOnce = true
  const state = jobPolling({
    serverJobId: 44, batchId: 'demo', status: 'RUNNING',
    tasks: [{ keyword:'travel bag', status:'RUNNING', tabId:99, pagesDone:1, ingestedCount:4, skippedCount:3, itemCount:7 },
      { keyword:'sock bag', status:'FAILED', error:'page failed' }]
  }, async (url,body)=>{
    posts.push([url, structuredClone(body)])
    if (url.endsWith('/complete') && rejectOnce) {
      rejectOnce = false
      throw Error('temporary outage')
    }
  })
  await state.poll()
  await state.poll()
  assert.equal(posts.length,1)
  assert.match(posts[0][0],/44\/progress$/)
  assert.equal(posts[0][1].tasks[0].ingestedCount,4)
  assert.equal(posts[0][1].tasks[0].tabId,undefined)
  state.batch.status = 'COMPLETED'
  state.batch.tasks[0].status = 'COMPLETED'
  await assert.rejects(state.poll(),/temporary outage/)
  assert.equal(state.wakes,0)
  await state.poll()
  assert.equal(state.batch.serverCompleted,true)
  assert.deepEqual(posts[1],posts[2])
  assert.equal(posts[2][1].progress.tasks[1].error,'page failed')
  assert.equal(state.wakes,1)
  await state.poll()
  assert.match(posts[3][0],/claim$/)
})

test('missing start acknowledgement is recovered by progress instead of falsely failing a running job', async () => {
  const paths = []
  const state = jobPolling(null, async path => {
    paths.push(path.split('/').pop())
    if(path.endsWith('/claim')) return {id:83,keywords:['mesh bags']}
    if(path.endsWith('/running')) throw Error('lost reply')
  })
  await state.poll()
  await state.poll()
  assert.deepEqual(paths,['claim','running','progress'])
  assert.equal(state.batch.status,'RUNNING')
})

test('only the assigned Amazon search tab attaches its own batch and term to product receipts', async () => {
  const binder=source.slice(source.indexOf('async function ingestSearchBatch'),source.indexOf('function ingestBatch('))
  const match=source.slice(source.indexOf('function matchesAmazonBatchSearch('),source.indexOf('\n}',source.indexOf('function matchesAmazonBatchSearch('))+2)
  const batch={serverJobId:5,batchId:'test-5',activeTaskId:'search',site:'US',
    tasks:[{tabId:62,taskId:'search',keyword:'mesh bag',status:'RUNNING'}]}
  const ingest=vm.runInNewContext(binder+'\n'+match+'\ningestSearchBatch',{
    URL,amazonSiteHost:()=> 'www.amazon.com',getAmazonKeywordBatch:async()=>batch,ingestBatch:x=>x
  })
  const page={tab:{id:62},url:'https://www.amazon.com/s?k=mesh+bag'}
  const payload={items:[{platform:'AMAZON',platformProductId:'B123456789'}],dispatch:{jobId:100}}
  const received=await ingest(payload,page)
  assert.deepEqual(structuredClone(received.dispatch),{jobId:5,batchId:'test-5',keyword:'mesh bag'})
  assert.equal((await ingest(payload,{tab:{id:63}})).dispatch,undefined)
  assert.equal((await ingest({...payload,detailVariants:true},page)).dispatch,undefined)
  await assert.rejects(ingest(payload,{...page,url:'https://www.amazon.com/s?k=other'}),/搜索页/)
})
