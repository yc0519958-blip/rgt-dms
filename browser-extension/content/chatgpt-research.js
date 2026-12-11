(async function () {
  const launchId = location.hash.match(/^#rgt-research=([a-f0-9-]{36})$/i)?.[1]
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  async function send(type, fields = {}) {
    const res = await chrome.runtime.sendMessage({ type: 'RGT_RESEARCH_' + type, ...fields })
    if (!res?.ok) throw new Error(res?.error || '扩展未响应，请刷新研究页')
    return res
  }

  let task, panel, label, retry, busy = false
  function status(text, allowRetry = false) {
    if (!panel) {
      panel = document.createElement('aside')
      panel.style.cssText = 'position:fixed;bottom:18px;right:18px;z-index:2147483647;max-width:340px;background:#173c36;color:white;padding:12px;border-radius:8px;font:14px/1.5 system-ui'
      label = document.createElement('span')
      label.setAttribute('role', 'status')
      retry = document.createElement('button')
      retry.textContent = '重试'
      retry.style.cssText = 'margin-left:8px;text-decoration:underline'
      retry.onclick = run
      panel.append(label, retry)
      document.body.append(panel)
    }
    label.textContent = 'RGT 市场选品 · ' + text
    retry.hidden = !allowRetry
  }

  function replyToTask() {
    const turns = [...document.querySelectorAll('[data-message-author-role]')]
    const index = turns.findLastIndex(el => el.dataset.messageAuthorRole === 'user' &&
      el.textContent.includes('RGT市场研究任务 ' + task.id))
    if (index < 0) return null
    const next = turns.slice(index + 1)
    const user = next.findIndex(el => el.dataset.messageAuthorRole === 'user')
    return (user < 0 ? next : next.slice(0, user)).filter(el => el.dataset.messageAuthorRole === 'assistant').at(-1)
  }

  function readReply(turn) {
    const blocks = [...turn.querySelectorAll('pre')].reverse().map(el => (el.querySelector('code') || el).textContent.trim())
    if (!blocks.length) {
      const text = turn.innerText.trim()
      const start = text.indexOf('{'), end = text.lastIndexOf('}')
      if (start >= 0 && end > start) blocks.push(text.slice(start, end + 1))
    }
    for (const block of blocks) {
      let parsed
      try { parsed = JSON.parse(block) } catch { continue }
      if (parsed?.runId !== task.id || !Array.isArray(parsed.directions)) continue
      const sources = new Set()
      for (const a of turn.querySelectorAll('a[href]')) {
        if (a.closest('pre,code')) continue
        const u = new URL(a.href, location.href)
        if (u.protocol !== 'https:' || u.origin === location.origin) continue
        sources.add(u.href)
        if (u.searchParams.has('utm_source')) {
          u.searchParams.delete('utm_source')
          sources.add(u.href)
        }
      }
      return { runId: task.id, directions: parsed.directions, sources: [...sources] }
    }
    return null
  }

  async function submit() {
    const deadline = Date.now() + 60000
    while (Date.now() < deadline) {
      const prompt = document.querySelector('#prompt-textarea, textarea[name="prompt-textarea"]')
      if (prompt && prompt.getClientRects().length) {
        const draft = (prompt.value ?? prompt.innerText).trim()
        if (draft && draft.replace(/\s+/g, ' ') !== task.prompt.trim().replace(/\s+/g, ' ')) throw new Error('输入框已有草稿，请保留草稿并从工作台重新打开研究')
        if (!draft) {
          prompt.focus()
          if (prompt instanceof HTMLTextAreaElement) {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(prompt, task.prompt)
            prompt.dispatchEvent(new Event('input', { bubbles: true }))
          } else if (!document.execCommand('insertText', false, task.prompt)) {
            throw new Error('未能填写研究要求，请刷新后重试')
          }
        }
        const button = document.querySelector('button[data-testid="send-button"], button#composer-submit-button')
        if (button && !button.disabled && button.getAttribute('aria-disabled') !== 'true') {
          await send('SENT', { id: task.id })
          task.sent = true
          button.click()
          return
        }
      }
      await sleep(400)
    }
    throw new Error('请完成 ChatGPT 登录或页面验证，然后点重试')
  }

  async function run() {
    if (busy) return
    busy = true
    try {
      task = await send('OPEN', { id: launchId })
      if (task.done) { status('此任务已处理，可返回工作台查看'); return }
      if (!task.id) return
      if (!task.sent && location.pathname === '/' && !document.querySelector('[data-message-author-role]')) {
        status('正在准备研究要求，请保持此页打开')
        await submit()
      }
      status('等待本次研究的完整回复；若输入框仍有研究草稿，请点击发送')
      const deadline = Date.now() + 12 * 60000
      let previous = ''
      while (Date.now() < deadline) {
        await sleep(1100)
        const turn = replyToTask()
        if (!turn || document.querySelector('[data-testid="stop-button"],button[aria-label="Stop streaming"]')) continue
        const result = readReply(turn)
        if (!result) continue
        const snapshot = JSON.stringify(result)
        if (previous !== snapshot) { previous = snapshot; continue }
        const saved = await send('REPLY', { id: task.id, reply: result })
        status(saved.status === 'DISPATCHED' ? '研究已回传，试采任务已建立' : '研究已回传，结果已保存')
        return
      }
      throw new Error('尚未收到含任务编号的完整 JSON。检查原对话，或从工作台重新打开研究')
    } catch (e) {
      if (launchId || task?.id) status(e.message, true)
    } finally { busy = false }
  }
  if (!document.body) await new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }))
  await run()
})()
