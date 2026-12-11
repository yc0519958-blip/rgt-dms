import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'

const view = readFileSync(new URL('../frontend/src/views/ResearchRecovery.vue', import.meta.url), 'utf8')
const script = view.split('<script setup>')[1].split('</script>')[0].replace(/^import .*$/gm, '')

test('manual recovery checks identity, preserves separate citations and binds the original tab to this task', async () => {
  const requests = []
  const calls = []
  const page = vm.runInNewContext(script + '\n;({raw, links, conversation, resumeUrl, restore, error})', {
    URL, defineProps: () => ({ id: 'current' }), ref: value => ({ value }), computed: read => ({ get value() { return read() } }),
    defineEmits: () => (...args) => calls.push(args),
    http: { post: async (path, body) => { requests.push([path, body]); return { id: 'current' } } }
  })
  page.conversation.value = 'https://chatgpt.com/c/existing'
  assert.equal(page.resumeUrl.value, 'https://chatgpt.com/c/existing#rgt-research=current')
  page.raw.value = JSON.stringify({ runId: 'other', directions: [] })
  await page.restore()
  assert.match(page.error.value, /编号不符/)
  assert.equal(requests.length, 0)
  const directions = [{ sourceUrl: 'https://example.org/unconfirmed' }]
  page.raw.value = JSON.stringify({ runId: 'current', directions })
  page.links.value = 'https://fyndiq.se/list'
  await page.restore()
  assert.deepEqual(JSON.parse(JSON.stringify(requests)), [['/market-research/current/reply', {
    runId: 'current', directions, sources: ['https://fyndiq.se/list']
  }]])
  assert.equal(calls.length, 1)
})
