import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import vm from 'node:vm'
import { createSelectionReplyFixture } from './fixtures/selection-reply-fixture.mjs'

const extension = new URL('../browser-extension/', import.meta.url)
const apiOrigin = 'http://localhost:8080'
const dms = { url: 'http://localhost:5173/candidate-data', tab: { id: 1 } }
const bearer = 'test-token'
const alarmName = 'rgt-selection-autorun'
const routes = '/api/candidate-data/selection'

function clone(value) {
  return structuredClone(value)
}

function event() {
  const listeners = new Set()
  return {
    addListener: fn => listeners.add(fn),
    removeListener: fn => listeners.delete(fn),
    emit: (...args) => Array.from(listeners, fn => fn(...args))
  }
}

function storage(values = {}) {
  return {
    async get(keys) {
      if (keys == null) return clone(values)
      if (typeof keys === 'string') keys = [keys]
      if (!Array.isArray(keys)) {
        return Object.fromEntries(Object.entries(keys).map(([key, fallback]) => [key, clone(values[key] ?? fallback)]))
      }
      return Object.fromEntries(keys.filter(key => Object.hasOwn(values, key)).map(key => [key, clone(values[key])]))
    },
    async set(entries) {
      Object.assign(values, clone(entries))
    },
    async remove(keys) {
      for (const key of Array.isArray(keys) ? keys : [keys]) delete values[key]
    }
  }
}

function json(data, status = 200) {
  const body = status < 400 ? { success: true, data } : { success: false, message: data }
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function makeHarness() {
  let now = Date.now()
  let nextTab = 50
  let dmsOpen = true
  let generationFailures = 0
  let matrixV2 = false
  let loseApplyResponse = false
  let failApply = false
  let worker
  const tabs = new Map()
  const matrices = new Map()
  const requests = { matrix: [], read: [], apply: [], png: [] }
  const dispatches = []
  const fills = []
  const missingIds = new Set()
  const alarms = new Map()
  const local = storage({ apiBase: apiOrigin, token: bearer, username: 'test', password: 'test' })
  let session = storage()

  const seedMatrix = (batchId, ids, applied = false, skippedIds = [], rows = 3, cols = 6) => {
    const cells = ids.map(id => ({ id, ...(matrixV2 && id === 18 ? { missingImage: true } : {}) }))
    const matrix = {
      batchId, rows, cols, prompt: `Analyze ${batchId}${matrixV2 ? " RGT_SELECTION_V2" : ""}`, applied, skippedIds,
      groups: [{ groupIndex: 1, cells, imageUrl: `${routes}/files/${batchId}/group-1.png` }]
    }
    matrices.set(batchId, matrix)
    return matrix
  }

  async function fetchBackend(rawUrl, opts = {}) {
    const url = new URL(rawUrl)
    assert.equal(url.origin, apiOrigin, 'the test must never contact an external service')
    const path = url.pathname
    const body = opts.body && JSON.parse(opts.body)
    const token = new Headers(opts.headers).get('authorization')

    if (path === '/api/auth/login') return json({ token: bearer })
    if (token !== `Bearer ${bearer}`) return json('Token expired', 401)
    if (path === '/api/extension/image-search-jobs/claim') return json(null)
    if (path === routes + '/matrix') {
      requests.matrix.push(body)
      if (generationFailures > 0) {
        generationFailures--
        return json('Backend temporarily unavailable', 503)
      }
      const batchId = 'CS-' + requests.matrix.length.toString().padStart(12, '0')
      const ids = body.candidateIds.filter(id => !missingIds.has(id))
      const skippedIds = body.candidateIds.filter(id => missingIds.has(id))
      if (!ids.length) return json({ groups: [], skippedIds })
      return json(seedMatrix(batchId, ids, false, skippedIds, body.rows, body.cols))
    }
    if (path.startsWith(routes + '/matrix/')) {
      const batchId = path.split('/').at(-1)
      requests.read.push(batchId)
      const matrix = matrices.get(batchId)
      return matrix ? json(matrix) : json('Unknown batch', 400)
    }
    if (path.startsWith(routes + '/files/')) {
      requests.png.push(path)
      return new Response(new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR1sAAAAASUVORK5CYII=", "base64")), { headers: { 'Content-Type': 'image/png' } })
    }
    if (path === routes + '/apply') {
      requests.apply.push(body)
      const matrix = matrices.get(body.batchId)
      if (!matrix) return json('Unknown batch', 400)
      const ids = matrix.groups[0].cells.map(cell => cell.id).sort()
      const actual = body.items.map(item => item.id).sort()
      if (JSON.stringify(ids) !== JSON.stringify(actual)) return json('Incomplete ratings', 400)
      if (failApply) {
        failApply = false
        return json('Temporarily unavailable', 503)
      }
      matrix.applied = true
      if (loseApplyResponse) {
        loseApplyResponse = false
        throw new TypeError('Connection lost after commit')
      }
      return json({ batchId: body.batchId, updated: ids.length })
    }
    assert.fail(`Unhandled mock API: ${path}`)
  }

  function startWorker({ clearSession = false } = {}) {
    if (clearSession) {
      session = storage()
      alarms.clear()
    }
    const runtime = {
      onInstalled: event(), onStartup: event(), onMessage: event(), onMessageExternal: event()
    }
    const onAlarm = event()
    const onUpdated = event()
    const onRemoved = event()
    const chrome = {
      runtime,
      storage: { local, session },
      alarms: {
        onAlarm,
        create(name, options) { alarms.set(name, clone(options)) },
        async get(name) { return alarms.get(name) },
        async clear(name) { return alarms.delete(name) }
      },
      tabs: {
        onUpdated,
        onRemoved,
        async query({ url } = {}) {
          const filters = Array.isArray(url) ? url : [url || '*']
          if (filters.some(s => s.includes(':5173'))) return dmsOpen ? [dms.tab] : []
          if (filters.some(s => s.includes('chatgpt.com'))) return Array.from(tabs.values(), clone)
          return []
        },
        async get(id) {
          if (!tabs.has(id)) throw new Error('Tab closed')
          return clone(tabs.get(id))
        },
        async create({ url }) {
          assert(url === 'about:blank' || new URL(url).hostname === 'chatgpt.com')
          const tab = { id: nextTab++, url, status: 'complete', windowId: 1 }
          tabs.set(tab.id, tab)
          if (url !== 'about:blank') dispatches.push(clone(tab))
          return clone(tab)
        },
        async update(id, changes) {
          const tab = tabs.get(id)
          assert(tab, 'the browser tab must exist')
          Object.assign(tab, changes)
          if (changes.url) {
            assert.equal(new URL(changes.url).hostname, 'chatgpt.com')
            dispatches.push(clone(tab))
          }
          return clone(tab)
        },
        async remove(id) {
          tabs.delete(id)
          onRemoved.emit(id, { isWindowClosing: false })
        },
        async reload() {},
        async sendMessage(id, message) {
          if (id === dms.tab.id) {
            return { ok: true }
          }
          if (!tabs.has(id)) throw new Error('Tab closed')
          if (message.type === 'RGT_SELECTION_PING') {
            return { ok: true, composerReady: true }
          }
          if (message.type === 'RGT_SELECTION_FILL') {
            fills.push({ id, message: clone(message) })
            return { ok: true }
          }
          return { ok: true }
        }
      },
      windows: { async update() {} },
      downloads: { async search() { return [] } }
    }
    const context = vm.createContext({
      chrome, URL, Headers, Response, AbortSignal, crypto: globalThis.crypto,
      fetch: fetchBackend, btoa, clearTimeout,
      console: { info() {}, warn() {}, error: console.error },
      Date: class extends Date { static now() { return now } },
      setInterval() {},
      setTimeout: (fn, time = 0) => setTimeout(() => {
        now += time
        fn()
      }, Math.min(time, 5))
    })
    function loadScript(file) {
      vm.runInContext(readFileSync(new URL(file, extension), 'utf8'), context, { filename: file })
    }
    context.importScripts = (...files) => files.forEach(loadScript)
    loadScript('background.js')
    worker = { runtime, onAlarm }
  }

  async function message(type, data = {}, sender = dms) {
    let resolveReply
    let responded = false
    const reply = new Promise(resolve => { resolveReply = resolve })
    const known = worker.runtime.onMessage.emit({ type, ...data }, sender, result => {
      responded = true
      resolveReply(clone(result))
    })
    assert(responded || known.some(Boolean), `no worker listener for ${type}`)
    let timeout
    try {
      return await Promise.race([
        reply,
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(new Error(`Worker did not respond to ${type}`)), 3000)
        })
      ])
    } finally {
      clearTimeout(timeout)
    }
  }

  async function eventually(check, description) {
    for (let attempt = 0; attempt < 100; attempt++) {
      const result = await check()
      if (result) return result
      await sleep(10)
    }
    assert.fail(`Timed out waiting for ${description}`)
  }

  const dmsMessage = (command, fields) => message('RGT_AUTORUN_' + command, fields)
  const sender = (tabId = dispatches.at(-1)?.id) => ({
    url: tabs.get(tabId)?.url || 'https://chatgpt.com/',
    tab: { id: tabId, url: tabs.get(tabId)?.url || 'https://chatgpt.com/' }
  })
  const status = async () => {
    const response = await dmsMessage('STATUS')
    assert.equal(response.ok, true)
    return response.run
  }
  const waitRun = (check, description) => eventually(async () => {
    const run = await status()
    return run && check(run) ? run : null
  }, description)
  const start = (ids, fields = {}) => dmsMessage('START', { ids, rows: 3, cols: 6, token: bearer, ...fields })
  const selection = (command, fields, tabId) => message('RGT_SELECTION_' + command, fields, sender(tabId))
  const ratings = batchId => matrices.get(batchId).groups[0].cells.map(({ id }) =>
    ({ id, grade: 'QUALIFIED', note: 'Test observation' }))
  const apply = batchId => selection('APPLY', { payload: { batchId, items: ratings(batchId) } })
  const setDmsOpen = open => { dmsOpen = open }
  const fireAlarm = () => worker.onAlarm.emit({ name: alarmName })
  const addUnrelatedChat = () => {
    const existing = { id: nextTab++, status: 'complete', url: 'https://chatgpt.com/c/unrelated' }
    tabs.set(existing.id, existing)
    return existing
  }

  startWorker()
  return {
    startWorker, start, status, dmsMessage, selection, ratings, apply, waitRun, eventually, requests,
    dispatches, fills, missingIds, setDmsOpen, fireAlarm, alarms, addUnrelatedChat, seedMatrix,
    navigateSelectionTab(url) { tabs.get(dispatches.at(-1).id).url = url },
    enableV2() { matrixV2 = true },
    failNextGenerations(count) { generationFailures = count },
    simulateLostApplyResponse() { loseApplyResponse = true },
    failNextApply() { failApply = true }
  }
}

function ids(count) {
  return Array.from({ length: count }, (_, i) => i + 1)
}

async function waiting(harness, cursor) {
  const run = await harness.waitRun(run => run.status === 'waiting' && run.cursor === cursor &&
    run.batchId && harness.fills.length >= Math.floor(cursor / (run.rows * run.cols)) + 1, `group at cursor ${cursor}`)
  const task = await harness.selection('GET_TASK')
  assert.equal(task.ok, true)
  assert.equal(task.task?.batchId, run.batchId)
  return run
}

test('processes two groups in series after the candidate page closes', async () => {
  const harness = makeHarness()
  assert.equal((await harness.start(ids(19))).ok, true)
  harness.setDmsOpen(false)
  const first = await waiting(harness, 0)
  assert.deepEqual(harness.requests.matrix.map(request => request.candidateIds), [ids(18)])
  const firstResult = await harness.apply(first.batchId)
  assert.equal(firstResult.ok, true)
  const last = await waiting(harness, 18)
  assert.deepEqual(harness.requests.matrix.map(request => request.candidateIds), [ids(18), [19]])
  const lastResult = await harness.apply(last.batchId)
  assert.equal(lastResult.ok, true)
  const complete = await harness.waitRun(run => run.status === 'completed', 'queue completion')
  assert.equal(complete.cursor, 19)
  assert.equal(complete.updated, 19)
  assert.equal(complete.skipped, 0)
  assert.equal(harness.dispatches.length, 2)
})

test('preserves the active batch across a service worker restart', async () => {
  const harness = makeHarness()
  assert.equal((await harness.start(ids(19))).ok, true)
  const first = await waiting(harness, 0)
  harness.setDmsOpen(false)
  const readsBefore = harness.requests.read.length
  harness.startWorker({ clearSession: true })
  harness.fireAlarm()
  const task = await harness.selection('GET_TASK')
  assert.equal(task.ok, true)
  assert.equal(task.task?.batchId, first.batchId)
  assert(harness.requests.read.length > readsBefore, 'the worker must recover the active batch')
  assert(harness.alarms.has(alarmName), 'the service worker must restore its watchdog')
  assert.equal(harness.dispatches.length, 1, 'restoring a batch must not open a second chat')
  const result = await harness.apply(first.batchId)
  assert.equal(result.ok, true)
  await waiting(harness, 18)
  assert.equal(harness.dispatches.length, 2)
})

test('pauses on an unusable reply and resumes from the same group after manual correction', async () => {
  const harness = makeHarness()
  assert.equal((await harness.start(ids(19))).ok, true)
  const first = await waiting(harness, 0)
  await harness.selection('WAIT_TIMEOUT', { batchId: first.batchId, reason: 'incomplete_response', parsedCount: 1 })
  const paused = await harness.waitRun(run => run.status === 'paused', 'recovery pause')
  assert.equal(paused.cursor, 0)
  assert.equal(paused.batchId, first.batchId)
  assert.equal(harness.requests.matrix.length, 1)
  const corrected = await harness.dmsMessage('APPLY', {
    batchId: first.batchId, items: harness.ratings(first.batchId), token: bearer
  })
  assert.equal(corrected.ok, true)
  const held = await harness.waitRun(run => run.cursor === 18, 'manual correction committed')
  if (held.status === 'paused') {
    assert.equal((await harness.dmsMessage('RESUME', { token: bearer })).ok, true)
  }
  await waiting(harness, 18)
  assert.equal(harness.requests.matrix.length, 2)
})

test('ignores a duplicate reply after advancing to the next batch', async () => {
  const harness = makeHarness()
  assert.equal((await harness.start(ids(19))).ok, true)
  const first = await waiting(harness, 0)
  assert.equal((await harness.apply(first.batchId)).ok, true)
  const next = await waiting(harness, 18)
  await harness.apply(first.batchId)
  const active = await harness.status()
  assert.equal(active.cursor, 18)
  assert.equal(active.batchId, next.batchId)
  assert.equal(harness.requests.apply.length, 1)
})

test('skips deleted candidates without shifting the next group', async () => {
  const harness = makeHarness()
  harness.missingIds.add(9)
  assert.equal((await harness.start(ids(19))).ok, true)
  const first = await waiting(harness, 0)
  assert.equal((await harness.apply(first.batchId)).ok, true)
  const next = await waiting(harness, 18)
  assert.equal(next.skipped, 1)
  assert.deepEqual(harness.requests.matrix[1].candidateIds, [19])
})

test('skips an entirely unavailable group and completes the last group', async () => {
  const harness = makeHarness()
  for (const id of ids(18)) harness.missingIds.add(id)
  assert.equal((await harness.start(ids(19))).ok, true)
  const next = await harness.waitRun(run => run.status === 'waiting' && run.cursor === 18, 'only usable group')
  await harness.eventually(() => harness.fills.length > 0, 'dispatch to ChatGPT')
  assert.deepEqual(harness.requests.matrix.map(request => request.candidateIds), [ids(18), [19]])
  assert.equal(next.skipped, 18)
  assert.equal((await harness.apply(next.batchId)).ok, true)
  const complete = await harness.waitRun(run => run.status === 'completed', 'queue completion')
  assert.equal(complete.updated, 1)
  assert.equal(complete.skipped, 18)
  assert.equal(harness.dispatches.length, 1)
})

test('a repeated start cannot replace an active queue', async () => {
  const harness = makeHarness()
  const started = await harness.start(ids(19))
  assert.equal(started.ok, true)
  const active = await waiting(harness, 0)
  await harness.start([200])
  const after = await harness.status()
  assert.equal(after.runId, active.runId)
  assert.equal(after.total, 19)
  assert.equal(after.batchId, active.batchId)
  assert.equal(harness.requests.matrix.length, 1)
})

test('retries a transient generation failure without dropping a group', async () => {
  const harness = makeHarness()
  harness.failNextGenerations(1)
  assert.equal((await harness.start(ids(19))).ok, true)
  const first = await waiting(harness, 0)
  assert.equal(first.updated, 0)
  assert.deepEqual(harness.requests.matrix.map(request => request.candidateIds), [ids(18), ids(18)])
  assert.equal(harness.dispatches.length, 1)
})

test('reconciles a committed result after the write response was lost', async () => {
  const harness = makeHarness()
  assert.equal((await harness.start(ids(19))).ok, true)
  const first = await waiting(harness, 0)
  harness.simulateLostApplyResponse()
  await harness.apply(first.batchId)
  harness.fireAlarm()
  const last = await waiting(harness, 18)
  assert.equal(last.updated, 18)
  assert.equal(harness.requests.apply.length, 1)
  assert.equal(harness.dispatches.length, 2)
})

test('opens a timed-out group for reply inspection and retries a queued write without the page', async () => {
  const harness = makeHarness()
  assert.equal((await harness.start([1])).ok, true)
  const run = await waiting(harness, 0)
  const { task } = await harness.selection('GET_TASK')
  const scope = { batchId: run.batchId, createdAt: task.createdAt }
  assert((await harness.selection('CLAIM_SEND', scope)).ok)
  assert((await harness.selection('WAIT_TIMEOUT', { ...scope, reason: 'wait_reply_timeout' })).ok)
  assert.equal((await harness.selection('GET_TASK')).task, null)
  const readOnly = (await harness.selection('GET_TASK', { observeOnly: true })).task
  assert.equal(readOnly.batchId, run.batchId)
  assert.equal(readOnly.observeOnly, true)
  assert.equal(readOnly.images, undefined)
  harness.failNextApply()
  assert.equal((await harness.apply(run.batchId)).queued, true)
  harness.setDmsOpen(false)
  harness.startWorker()
  const finished = await harness.waitRun(task => task.status === 'completed', 'queued result recovery')
  assert.equal(finished.updated, 1)
  assert.equal(harness.requests.apply.length, 2)
  assert.equal(harness.dispatches.length, 1)
})

test('user pause allows the sent group to finish and holds the next group', async () => {
  const harness = makeHarness()
  assert.equal((await harness.start(ids(19))).ok, true)
  const first = await waiting(harness, 0)
  assert.equal((await harness.dmsMessage('PAUSE')).run.status, 'paused')
  assert.equal((await harness.apply(first.batchId)).ok, true)
  const paused = await harness.status()
  assert.equal(paused.cursor, 18)
  assert.equal(paused.status, 'paused')
  assert.equal(harness.requests.matrix.length, 1)
  assert.equal((await harness.dmsMessage('RESUME', { token: bearer })).ok, true)
  await waiting(harness, 18)
})

test('uses a dedicated ChatGPT tab and rejects an unrelated page result', async () => {
  const harness = makeHarness()
  const unrelated = harness.addUnrelatedChat()
  assert.equal((await harness.start([1])).ok, true)
  const run = await waiting(harness, 0)
  assert.notEqual(harness.dispatches[0].id, unrelated.id)
  assert.equal((await harness.selection('GET_TASK', {}, unrelated.id)).task, null)
  const late = await harness.selection('APPLY', {
    payload: { batchId: run.batchId, items: harness.ratings(run.batchId) }
  }, unrelated.id)
  assert.equal(late.ok, false)
  assert.equal(harness.requests.apply.length, 0)
  assert.equal((await harness.apply(run.batchId)).ok, true)
})

test('stopping the queue prevents a late writeback and subsequent dispatch', async () => {
  const harness = makeHarness()
  assert.equal((await harness.start(ids(19))).ok, true)
  const first = await waiting(harness, 0)
  assert.equal((await harness.dmsMessage('STOP')).run.status, 'stopped')
  assert.equal((await harness.apply(first.batchId)).ok, false)
  harness.fireAlarm()
  const stopped = await harness.status()
  assert.equal(stopped.cursor, 0)
  assert.equal(harness.requests.apply.length, 0)
  assert.equal(harness.requests.matrix.length, 1)
})

test('only one send can be claimed and the claim survives a worker restart', async () => {
  const harness = makeHarness()
  assert.equal((await harness.start([1])).ok, true)
  const run = await waiting(harness, 0)
  const { task } = await harness.selection('GET_TASK')
  const claim = { batchId: run.batchId, createdAt: task.createdAt }
  const claims = await Promise.all([
    harness.selection('CLAIM_SEND', claim),
    harness.selection('CLAIM_SEND', claim)
  ])
  assert.equal(claims.filter(result => result.ok).length, 1)
  harness.startWorker({ clearSession: true })
  assert.equal((await harness.selection('CLAIM_SEND', claim)).ok, false)
  const restored = await harness.selection('GET_TASK')
  assert.equal(restored.task?.batchId, run.batchId)
  assert.equal(restored.task?.submissionState, 'attempted')
  assert.equal(harness.dispatches.length, 1)
  assert.equal((await harness.apply(run.batchId)).ok, true)
})

test('retries an attempted group only after exact proof confirms no send occurred', async () => {
  const harness = makeHarness()
  assert.equal((await harness.start([1])).ok, true)
  const run = await waiting(harness, 0)
  const { task } = await harness.selection('GET_TASK')
  const scope = {
    runId: run.runId,
    batchId: run.batchId,
    createdAt: task.createdAt,
    draftMatches: true,
    attachmentsMatch: true,
    sendReady: true,
    userTurn: false,
    assistantTurn: false
  }
  assert.equal((await harness.selection('CLAIM_SEND', {
    batchId: run.batchId, createdAt: task.createdAt
  })).ok, true)

  const invalidProofs = [
    { ...scope, draftMatches: false },
    { ...scope, attachmentsMatch: false },
    { ...scope, sendReady: false },
    { ...scope, userTurn: true },
    { ...scope, assistantTurn: true },
    { ...scope, runId: 'stale-run' },
    { ...scope, batchId: 'CS-STALE000000' },
    { ...scope, createdAt: task.createdAt - 1 }
  ]
  for (const proof of invalidProofs) {
    assert.equal((await harness.selection('RETRY_UNSENT', proof)).ok, false)
  }
  assert.equal((await harness.selection('GET_TASK')).task?.submissionState, 'attempted')
  const conversationUrl = 'https://chatgpt.com/c/already-created'
  harness.navigateSelectionTab(conversationUrl)
  assert.equal((await harness.selection('PROGRESS', {
    batchId: run.batchId, createdAt: task.createdAt, phase: 'waiting',
    message: '等待回复', parsedCount: 0, conversationUrl
  })).ok, true)
  assert.equal((await harness.selection('RETRY_UNSENT', scope)).ok, false)
  assert.equal((await harness.status()).conversationUrl, conversationUrl)

  const clean = makeHarness()
  assert.equal((await clean.start([1])).ok, true)
  const cleanRun = await waiting(clean, 0)
  const { task: cleanTask } = await clean.selection('GET_TASK')
  const cleanProof = { ...scope, runId: cleanRun.runId, batchId: cleanRun.batchId, createdAt: cleanTask.createdAt }
  assert.equal((await clean.selection('CLAIM_SEND', {
    batchId: cleanRun.batchId, createdAt: cleanTask.createdAt
  })).ok, true)

  assert.equal((await clean.selection('RETRY_UNSENT', cleanProof)).ok, true)
  const retried = await clean.selection('GET_TASK')
  assert.equal(retried.task?.submissionState, '')
  assert.equal((await clean.status()).phase, 'retrying')
  assert.equal((await clean.selection('CLAIM_SEND', {
    batchId: cleanRun.batchId, createdAt: cleanTask.createdAt
  })).ok, true)
  assert.equal((await clean.selection('CLAIM_SEND', {
    batchId: cleanRun.batchId, createdAt: cleanTask.createdAt
  })).ok, false)
  assert.equal(clean.dispatches.length, 1)
  assert.equal(clean.requests.apply.length, 0)
})

test('migration counts a previously applied matrix and starts at the next group', async () => {
  const harness = makeHarness()
  const batchId = 'CS-OLD123456789'
  harness.seedMatrix(batchId, ids(18), true)
  const started = await harness.start(ids(19), { batchId })
  assert.equal(started.ok, true)
  await harness.eventually(() => harness.fills.length > 0, 'dispatching only the remaining group')
  const next = await harness.status()
  assert.equal(next.cursor, 18)
  assert.equal(next.updated, 18)
  assert.notEqual(next.batchId, batchId)
  assert.deepEqual(harness.requests.matrix.map(request => request.candidateIds), [[19]])
  assert.deepEqual(harness.requests.apply, [])
  assert.equal(harness.dispatches.length, 1)
})

test('migration resumes the saved ChatGPT conversation without obtaining another send claim', async () => {
  const harness = makeHarness()
  const batchId = 'CS-OLD123456789'
  const conversationUrl = 'https://chatgpt.com/c/previous-conversation'
  harness.seedMatrix(batchId, [1])
  const started = await harness.start([1], { batchId, conversationUrl })
  assert.equal(started.ok, true)
  const next = await waiting(harness, 0)
  assert.equal(next.batchId, batchId)
  const { task } = await harness.selection('GET_TASK')
  assert.equal(task.submissionState, 'attempted')
  assert.equal((await harness.selection('CLAIM_SEND', { batchId, createdAt: task.createdAt })).ok, false)
  assert.deepEqual(harness.dispatches.map(tab => tab.url), [conversationUrl])
  assert.deepEqual(harness.requests.matrix, [])
  assert.equal((await harness.apply(batchId)).ok, true)
})

test('progress snapshots validate the sender, group, phase, and conversation URL', async () => {
  const harness = makeHarness()
  const unrelated = harness.addUnrelatedChat()
  assert.equal((await harness.start(ids(19))).ok, true)
  const run = await waiting(harness, 0)
  const { task } = await harness.selection('GET_TASK')
  const scope = { batchId: run.batchId, createdAt: task.createdAt }
  const progress = { ...scope, phase: 'partial', message: '评级 3/18', parsedCount: 3 }
  const before = await harness.status()
  await harness.selection('PROGRESS', progress, unrelated.id)
  await harness.selection('PROGRESS', { ...progress, phase: 'invalid-phase' })
  await harness.selection('PROGRESS', { ...progress, createdAt: task.createdAt - 10 })
  assert.equal((await harness.status()).revision, before.revision)
  assert.equal((await harness.selection('CLAIM_SEND', scope)).ok, true)
  const conversationUrl = 'https://chatgpt.com/c/current-conversation'
  harness.navigateSelectionTab(conversationUrl)
  await harness.selection('PROGRESS', { ...progress, conversationUrl: 'https://chatgpt.com/c/unrelated' })
  const first = await harness.status()
  assert.equal(first.phase, 'partial')
  assert.equal(first.parsedCount, 3)
  assert.equal(first.expectedCount, 18)
  assert.equal(first.conversationUrl, '')
  assert(first.lastActivityAt > 0)
  assert(first.phaseHistory.some(entry => entry.phase === 'partial'))
  await harness.selection('PROGRESS', { ...progress, phase: 'generating', parsedCount: 99, conversationUrl })
  const second = await harness.status()
  assert.equal(second.conversationUrl, conversationUrl)
  assert.equal(second.parsedCount, 18)
  assert(second.revision > first.revision)
})

test('multiple keywords never share a matrix and progress counts short tails', async () => {
  const harness = makeHarness()
  const groups = [{ keyword: 'lamps', ids: ids(20) }, { keyword: 'storage', ids: [21, 22, 23] }]
  assert.equal((await harness.start(ids(23), { groups })).ok, true)
  let run = await waiting(harness, 0)
  assert.equal(run.matrixCount, 3)
  assert.equal(run.keyword, 'lamps')
  assert.equal((await harness.apply(run.batchId)).ok, true)
  run = await waiting(harness, 18)
  assert.equal(run.matrixNumber, 2)
  assert.equal((await harness.apply(run.batchId)).ok, true)
  run = await waiting(harness, 20)
  assert.equal(run.keyword, 'storage')
  assert.equal(run.matrixNumber, 3)
  assert.deepEqual(harness.requests.matrix.map(x => x.candidateIds), [ids(18), [19, 20], [21, 22, 23]])
  assert.equal((await harness.apply(run.batchId)).ok, true)
  run = await harness.waitRun(r => r.status === 'completed', 'grouped completion')
  assert.equal(run.updated, 23)
  assert.deepEqual(run.keywordGroups.map(g => g.processed), [20, 3])
})

test('rejects a keyword plan with duplicate candidate IDs', async () => {
  const harness = makeHarness()
  const result = await harness.start([1, 2], { groups: [{ keyword: 'a', ids: [1] }, { keyword: 'b', ids: [1, 2] }] })
  assert.equal(result.ok, false)
  assert.equal(harness.requests.matrix.length, 0)
})

test('matrix contract rejects silent omissions, duplicate skips, reordered IDs and corrupt PNG', () => {
  const source = readFileSync(new URL('selection-autorun.js', extension), 'utf8')
  const snippet = source.slice(source.indexOf('function validateAutorunMatrix('), source.indexOf('async function generateAutorunMatrix('))
  const sandbox = vm.createContext({})
  vm.runInContext(snippet + '\nglobalThis.contract = { validateAutorunMatrix, validateAutorunPng }', sandbox)
  const { validateAutorunMatrix, validateAutorunPng } = sandbox.contract
  const matrix = { batchId: 'CS-123456789012', prompt: 'review', groups: [{ cells: [{ id: 1 }, { id: 3 }] }], skippedIds: [2] }
  assert.deepEqual(Array.from(validateAutorunMatrix(matrix, [1,2,3])), [1,3])
  assert.throws(() => validateAutorunMatrix({ ...matrix, skippedIds: [] }, [1,2,3]), /漏项/)
  assert.throws(() => validateAutorunMatrix({ ...matrix, skippedIds: [1] }, [1,2,3]), /漏项/)
  assert.throws(() => validateAutorunMatrix({ ...matrix, groups: [{ cells: [{id:3},{id:1}] }] }, [1,2,3]), /错位/)
  assert.throws(() => validateAutorunPng(new Uint8Array([137,80,78,71]).buffer), /PNG/)
  assert.throws(() => validateAutorunPng(new TextEncoder().encode('<html>error</html>').buffer), /PNG/)
})

test('v2 whole group is saved only after exact index, ID and missing-image validation', async () => {
  const harness = makeHarness()
  harness.enableV2()
  assert.equal((await harness.start(ids(18))).ok, true)
  const run = await waiting(harness, 0)
  const { task } = await harness.selection('GET_TASK')
  assert.equal(task.requirePosition, true)
  assert.deepEqual(task.missingImageIds, [18])
  const items = harness.ratings(run.batchId).map((item, i) => ({
    ...item, index: i + 1,
    grade: item.id === 18 ? 'CONDITIONAL' : 'QUALIFIED',
    note: item.id === 18 ? '主图未加载，需核查' : '商品主体可辨'
  }))
  const submit = items => harness.selection('APPLY', { createdAt: task.createdAt, payload: { batchId: run.batchId, items } })
  assert.equal((await submit(items.slice(0, 17))).ok, false)
  assert.equal((await submit(items.map(x => x.id === 18 ? {...x, grade:'QUALIFIED'} : x))).ok, false)
  assert.equal((await submit(items.map(x => x.id === 1 ? {...x, index:2} : x))).ok, false)
  assert.equal(harness.requests.apply.length, 0)
  assert.equal((await submit(items)).ok, true)
  assert.equal(harness.requests.apply.length, 1)
  assert.equal((await harness.status()).updated, 18)
  assert.equal((await harness.status()).status, 'completed')
})

for (const [firstCount, secondCount] of [[20,3], [120,37]]) {
test(`end-to-end: ${firstCount + secondCount} candidates, keyword groups, rendered replies, restart and writeback bridge`, async () => {
  const h = makeHarness()
  h.enableV2()
  const total = firstCount + secondCount
  const allIds = ids(total)
  const groups = [{ keyword: 'lamps', ids: allIds.slice(0,firstCount) }, { keyword: 'storage', ids: allIds.slice(firstCount) }]
  const cursors = groups.flatMap((group, i) => Array.from({length: Math.ceil(group.ids.length / 18)}, (_, batch) => (i ? firstCount : 0) + batch * 18))
  assert.equal((await h.start(allIds, { groups })).ok, true)
  const f = createSelectionReplyFixture((message, callback) => {
    assert.equal(message.type, 'RGT_SELECTION_APPLY')
    h.selection('APPLY', message).then(callback)
  })
  for (const cursor of cursors) {
    const run = await waiting(h, cursor)
    const { task } = await h.selection('GET_TASK')
    assert.equal((await h.selection('CLAIM_SEND', { batchId: task.batchId, createdAt: task.createdAt })).ok, true)
    const items = task.expectedIds.map((id, i) => ({
      index: i + 1, id: 'RG-' + String(id).padStart(7, '0'),
      grade: id === 18 ? 'CONDITIONAL' : 'QUALIFIED',
      note: id === 18 ? '缺少主图，需复核' : '商品主体清晰'
    }))
    const render = (entries, batchId = task.batchId) => f.page([
      f.node('article', {'data-message-author-role':'user'}, task.prompt),
      f.node('article', {'data-message-author-role':'assistant'}, '', [
        f.node('pre', {}, '', [f.node('code', {}, JSON.stringify({batchId, items: entries}))])
      ])
    ])
    const before = h.requests.apply.length
    render(items.slice(0,-1))
    assert.equal(f.ready(f.inspect(task).parsed, task), false)
    render(items.map((x,i) => i === 0 ? {...x,index:99} : x))
    assert.equal(f.ready(f.inspect(task).parsed, task), false)
    render(items, 'CS-999999999999')
    assert.equal(f.ready(f.inspect(task).parsed, task), false)
    assert.equal(h.requests.apply.length, before)
    render(items)
    assert.equal(f.submitted(task), true)
    if (cursor === 18) {
      h.startWorker({ clearSession: true })
      h.fireAlarm()
      assert.equal((await h.selection('GET_TASK')).task.batchId, run.batchId)
    }
    const parsed = f.inspect(task).parsed
    assert.equal(f.ready(parsed, task), true)
    const result = await f.apply(task, parsed)
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(h.requests.apply.length, before + 1)
  }
  const complete = await h.waitRun(r => r.status === 'completed', 'end-to-end completion')
  assert.equal(complete.updated, total)
  assert.equal(complete.cursor, total)
  assert.deepEqual(complete.keywordGroups.map(g => g.processed), [firstCount,secondCount])
  assert.deepEqual(h.requests.apply.flatMap(r => r.items.map(i => i.id)), allIds)
  assert.equal(new Set(h.requests.png).size, cursors.length)
  assert.equal(h.dispatches.length, cursors.length)
})
}

test('keyword review compares winners from sheets 1 and 7 and commits only the final winner after restart', async () => {
  const h = makeHarness()
  h.enableV2()
  const groups = [{ keyword: 'coasters', ids: ids(120) }, { keyword: 'lamps', ids: [121] }]
  // Drive the production content-script bridge, including its field allowlist.
  let onPageMessage
  let acknowledge
  const ack = new Promise(resolve => { acknowledge = resolve })
  const window = {
    location: {origin: 'http://localhost:5173'},
    addEventListener(type, fn) { if (type === 'message') onPageMessage = fn },
    postMessage(msg) { if (msg.type === 'RGT_AUTORUN_ACK') acknowledge(msg) }
  }
  const runtime = { id:'test-extension', onMessage:event(), sendMessage(msg, callback) {
    h.dmsMessage('START', msg).then(callback)
  } }
  vm.runInNewContext(readFileSync(new URL('content/dms-bridge.js', extension), 'utf8'), {
    window, chrome: {runtime}, document: {documentElement: {dataset:{}}}
  })
  onPageMessage({ source:window, origin:window.location.origin, data: {
    source:'RGT_DMS', type:'RGT_AUTORUN_START', ids:ids(121), groups, keywordReview:true,
    rows:3, cols:6, token:bearer
  } })
  assert.equal((await ack).ok, true)
  const apply = async (task, gradeFor) => {
    const items = task.expectedIds.map((id,i) => ({
      id, index: i + 1, grade: id === 18 ? 'CONDITIONAL' : gradeFor(id),
      note: id === 1 && task.expectedIds.length === 2 ? '同款，保留 RG-0000120' : '逐格观察'
    }))
    const res = await h.selection('APPLY', { payload: { batchId: task.batchId, items } })
    assert.equal(res.ok, true, res.error)
  }
  for (let cursor = 0; cursor < 120; cursor += 18) {
    await waiting(h, cursor)
    await apply((await h.selection('GET_TASK')).task, id => [1,120].includes(id) ? 'QUALIFIED' : 'DISQUALIFIED')
    assert.equal(h.requests.apply.length, 0, 'initial grades must remain provisional')
  }
  await waiting(h, 120)
  h.startWorker({ clearSession: true })
  h.fireAlarm()
  const {task} = await h.selection('GET_TASK')
  assert.deepEqual(task.expectedIds, [1,120])
  assert.match(task.prompt, /同款复核/)
  assert.match(task.prompt, /coasters/)
  h.simulateLostApplyResponse()
  await apply(task, id => id === 120 ? 'QUALIFIED' : 'DISQUALIFIED')
  // A simulated alarm wakes a delayed final-write retry.
  await h.eventually(async () => {
    const run = await h.status()
    if (run.error) h.fireAlarm()
    return run.keyword === 'lamps' && run.status === 'waiting' && !run.reviewPhase
  }, 'next independent keyword')
  const writes = new Map(h.requests.apply.map(r => [r.batchId,r.items]))
  const rows = [...writes.values()].flat()
  assert.equal(rows.length, 120)
  assert.deepEqual(rows.filter(i => i.grade === 'QUALIFIED').map(i => i.id), [120])
  assert.match(rows.find(i => i.id === 1).note, /RG-0000120/)
  assert.equal((await h.status()).updated, 120)
  await apply((await h.selection('GET_TASK')).task, () => 'QUALIFIED')
  assert.equal((await h.status()).status, 'completed')
})

test('large keyword comparison plan shows every pair of survivors together', () => {
  const source = readFileSync(new URL('selection-autorun.js', extension), 'utf8')
  const context = vm.createContext({})
  vm.runInContext(source.slice(source.indexOf('function planKeywordComparisons'), source.indexOf('async function stageKeywordResult')), context)
  const review = { batches: [ids(18), ids(18).map(i => i+18), [37]].map(group => ({
    items: group.map(id => ({id,grade:'QUALIFIED'}))
  })) }
  context.planKeywordComparisons({review})
  const pairs = new Set()
  while (review.phase === 'compare') {
    const group = context.comparisonIds(review)
    assert(group.length <= 18)
    for (const a of group) for (const b of group) if (a < b) pairs.add(a + ',' + b)
    context.advanceComparison(review, new Set())
  }
  assert.equal(pairs.size, 37 * 36 / 2)
})
