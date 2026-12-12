import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import { webcrypto } from 'node:crypto'

const view = readFileSync(new URL('../frontend/src/views/MarketResearchView.vue', import.meta.url), 'utf8')
const script = view.split('<script setup>')[1].split('</script>')[0].replace(/^import .*$/gm, '')

function mount(http, crypto = { getRandomValues: bytes => webcrypto.getRandomValues(bytes) }, open = () => null, query = {}) {
  return vm.runInNewContext(script + '\n;({ start, refresh, busy, error, current, entry, destination, direction, reviewTrial, feedback, selectedMode })', {
    document: { getElementById: () => null }, window: { open }, http, crypto, ref: value => ({ value }), computed: read => ({ get value() { return read() } }),
    useRoute: () => ({query}), onMounted() {}, onUnmounted() {}
  })
}

test('opening a candidate’s research requests and selects its original run before newer research', async () => {
  const run = '11111111-1111-4111-8111-111111111111'
  let requested
  const page = mount({ get: async (_, options) => {
    requested = options.params.include
    return { runs: [{ id: 'newer' }, { id: run }] }
  } }, undefined, undefined, { run })
  await page.refresh()
  assert.equal(requested, run)
  assert.equal(page.current.value.id, run)
})

test('LAN HTTP startup selects the created task even when an older refresh finishes later', async () => {
  let finishRefresh
  const page = mount({
    get: () => new Promise(resolve => { finishRefresh = resolve }),
    post: async (_, body) => {
      assert.match(body.requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
      return { id: body.requestId, status: 'QUEUED' }
    }
  })
  const refreshing = page.refresh()
  await page.start()
  finishRefresh({ configured: true, runs: [] })
  await refreshing
  assert.equal(page.current.value.status, 'QUEUED')
  assert.equal(page.busy.value, false)
})

test('a failed submission displays the server message and retries with the same id', async () => {
  const ids = []
  const page = mount({ post: async (_, body) => {
    ids.push(body.requestId)
    if (ids.length === 1) throw { response: { data: { message: '研究任务建立失败' } } }
    return { id: body.requestId }
  } })
  await page.start()
  assert.match(page.error.value, /研究任务建立失败/)
  assert.equal(page.busy.value, false)
  await page.start()
  assert.equal(ids[0], ids[1])
  assert.equal(page.current.value.id, ids[0])
})

test('request id failure releases the start button and displays the error', async () => {
  const page = mount({}, { getRandomValues() { throw new Error('random unavailable') } })
  await page.start()
  assert.equal(page.busy.value, false)
  assert.equal(page.error.value, 'random unavailable')
})

test('opens the ChatGPT website for the saved run and keeps credentials out of the URL', async () => {
  let navigated
  const tab = { opener: {}, location: { replace(url) { navigated = url } } }
  const page = mount({ post: async (_, body) => ({ id: body.requestId, status: 'QUEUED' }) },
    undefined, () => tab)
  await page.start()
  assert.equal(tab.opener, null)
  assert.equal(navigated, 'https://chatgpt.com/#rgt-research=' + page.current.value.id)
})

test('market choice is persisted and changing sales market produces a different retry id', async () => {
  const requests = []
  const page = mount({ post: async (_, body) => {
    requests.push(body)
    throw new Error('temporary error')
  } })
  await page.start()
  page.entry.value = 'US'
  page.destination.value = 'FYNDIQ'
  await page.start()
  assert.deepEqual(requests.map(r => r.mode), ['FYNDIQ', 'US_TO_FYNDIQ'])
  assert.notEqual(requests[0].requestId, requests[1].requestId)
})

test('expansion uses distinct qualified candidates and carries their market into the next brief', async () => {
  const run = { id: 'source', mode: 'FYNDIQ' }
  const page = mount({ get: async (path, options) => {
    if (path === '/market-research') return { runs: [run] }
    assert.equal(options.params.grade, 'QUALIFIED')
    return options.params.keyword === 'first' ? [1, 2] : [2, 3]
  } })
  await page.refresh()
  await page.reviewTrial(run, { name: '可拆收纳' }, ['first', 'second'])
  assert.equal(page.selectedMode(), 'FOCUS_FYNDIQ')
  assert.match(page.direction.value, /已达标 3 件.*重复命中 1 次/)
})
