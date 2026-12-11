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
