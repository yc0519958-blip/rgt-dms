import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'

const script = readFileSync(new URL('../browser-extension/content/chatgpt-research.js', import.meta.url), 'utf8')
const id = '12345678-1234-1234-1234-123456789abc'
const prompt = 'RGT市场研究任务 ' + id

for (const cancel of [false, true]) {
  test(cancel ? 'cancel before send stops submission' : 'visible alternative editor sends once and confirms the user turn', async () => {
    const messages = [], turns = []
    let clicks = 0, checks = 0
    const node = () => ({ style: {}, append() {}, setAttribute() {}, querySelector: () => null })
    const button = {
      dataset: {}, title: '发送', getAttribute: () => null, getClientRects: () => [1], isConnected: true,
      click() { clicks++; turns.push({ textContent: prompt }) }
    }
    const form = { querySelectorAll: () => [button] }
    const editor = {
      innerText: '', isContentEditable: true, focus() {}, getClientRects: () => [1],
      closest: selector => selector.startsWith('form') ? form : null
    }
    const document = {
      body: node(), createElement: node, querySelector: () => null,
      execCommand(_, __, value) { editor.innerText = value; return true },
      querySelectorAll(selector) {
        if (selector.includes('[data-message-author-role="user"]')) return turns
        if (selector.includes('main [contenteditable')) return [editor]
        return []
      }
    }
    const sendMessage = async ({ type }) => {
      messages.push(type)
      if (type.endsWith('_OPEN')) return { ok: true, id, prompt }
      if (type.endsWith('_STATUS')) {
        checks++
        return { ok: true, status: checks === (cancel ? 2 : 3) ? 'CANCELLED' : 'RESEARCHING' }
      }
      return { ok: true }
    }
    let time = 0
    await vm.runInNewContext(script, { location: { hash: '#rgt-research=' + id, pathname: '/' },
      chrome: { runtime: { sendMessage } }, document, HTMLTextAreaElement: class {},
      Date: { now: () => time }, setTimeout(fn, ms) { time += ms; fn() }
    })
    assert.equal(editor.innerText, prompt)
    assert.equal(clicks, cancel ? 0 : 1)
    assert.equal(messages.includes('RGT_RESEARCH_SENT'), !cancel)
  })
}

test('recovers a finished reply without author wrappers and retries only the local handoff on outage', async () => {
  const results = []
  const expected = { runId: id, directions: [{ name: 'storage' }] }
  const source = 'https://fyndiq.se/kategori/forvaring/'
  const container = { querySelectorAll: selector => selector === 'pre' ? [pre] : [{ href: source, closest: () => null }] }
  const pre = {
    textContent: JSON.stringify(expected), querySelector: () => null,
    closest: selector => selector.startsWith('form') ? null : container
  }
  const node = () => ({ style: {}, append() {}, setAttribute() {} })
  const document = {
    body: node(), createElement: node, querySelector: () => null,
    querySelectorAll: selector => selector === 'main pre' ? [pre] : []
  }
  const sendMessage = async message => {
    if (message.type.endsWith('_OPEN')) return { ok: true, id, prompt, sent: true }
    if (message.type.endsWith('_REPLY')) {
      results.push(message.reply)
      if (results.length===1) return {ok:false,retryable:true}
    }
    return { ok: true, status: 'RESEARCHING' }
  }
  await vm.runInNewContext(script, { location: { hash: '#rgt-research=' + id, pathname: '/c/abc', href: 'https://chatgpt.com/c/abc', origin: 'https://chatgpt.com' },
    chrome: { runtime: { sendMessage } }, URL, document, setTimeout(fn) { fn() }
  })
  assert.equal(results.length, 2)
  assert.deepEqual(results[0], results[1])
  assert.deepEqual(JSON.parse(JSON.stringify(results[0])), { ...expected, sources: [source] })
})
