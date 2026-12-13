(async function () {
  const launchId = location.hash.match(/^#rgt-research=([a-f0-9-]{36})$/i)?.[1]
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  async function send(type, fields = {}) {
    // Retry only the local handoff for this ID. Never repeat the ChatGPT send click.
    const waits = [2000, 5000, 10000]
    for (let attempt = 0; ; attempt++) {
      const res = await chrome.runtime.sendMessage({ type: 'RGT_RESEARCH_' + type, ...fields })
      if (res?.ok) return res
      if (!res?.retryable || attempt >= waits.length) throw new Error(res?.error || '扩展未响应，请刷新研究页')
      await sleep(waits[attempt])
    }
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

  function offerPrompt() {
    if (!task?.prompt || panel.querySelector('details')) return
    const details = document.createElement('details')
    const summary = document.createElement('summary')
    summary.textContent = '查看或复制研究要求'
    const field = document.createElement('textarea')
    field.readOnly = true
    field.value = task.prompt
    field.style.width = '100%'
    field.onclick = () => field.select()
    const copy = document.createElement('button')
    copy.textContent = '复制研究要求'
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(field.value); copy.textContent = '已复制' }
      catch { field.focus(); field.select() }
    }
    details.append(summary, field, copy)
    panel.append(details)
  }

  function taskTurn() {
    return [...document.querySelectorAll('[data-message-author-role="user"]')].some(el =>
      el.textContent.includes('RGT市场研究任务 ' + task.id))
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

  // Some ChatGPT workspaces render code blocks without the author-role wrapper.
  // Use the UUID inside an answer's JSON to recover even when the user turn is virtualized.
  function submittedAnswer() {
    const turn = replyToTask()
    if (turn) {
      const result = readReply(turn)
      if (result) return result
    }
    for (const pre of [...document.querySelectorAll('main pre')].reverse()) {
      if (pre.closest('form, aside, [contenteditable="true"], [data-message-author-role="user"]')) continue
      if (!pre.textContent.includes(task.id)) continue
      const container = pre.closest('[data-message-author-role="assistant"], article, [data-testid^="conversation-turn"]') || pre.parentElement
      if (container) {
        const result = readReply(container)
        if (result) return result
      }
    }
    return null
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

  let nextStatusCheck = 0
  async function stillActive(force = false) {
    if (!force && Date.now() < nextStatusCheck) return true
    nextStatusCheck = Date.now() + 15000
    const result = await send('STATUS', { id: task.id })
    if (['QUEUED', 'RESEARCHING'].includes(result.status)) return true
    status(result.status === 'CANCELLED' ? '任务已取消' : '任务已处理，可返回工作台查看')
    panel.querySelector('details')?.remove()
    return false
  }

  async function submit() {
    const deadline = Date.now() + 60000
    let foundEditor = false, clicked = false
    const normalize = value => value.trim().replace(/\s+/g, ' ')
    while (Date.now() < deadline) {
      if (!await stillActive()) return false
      if (taskTurn() || submittedAnswer() || (clicked && /^\/c\//.test(location.pathname))) {
        await send('SENT', { id: task.id })
        return true
      }
      const editors = document.querySelectorAll('#prompt-textarea, textarea[name="prompt-textarea"], main textarea, main [contenteditable="true"], form [contenteditable="true"], [data-testid="composer"] textarea')
      const prompt = [...editors].find(el => (el.isContentEditable || el instanceof HTMLTextAreaElement) &&
        el.getClientRects().length && !el.closest('aside, [data-message-author-role]') && !el.readOnly && !el.disabled)
      if (prompt && !clicked) {
        foundEditor = true
        const draft = normalize(prompt.value ?? prompt.innerText)
        if (draft && draft !== normalize(task.prompt)) throw new Error('输入框已有其他草稿，请从工作台重新打开研究')
        if (!draft) {
          prompt.focus()
          if (prompt instanceof HTMLTextAreaElement) {
            Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(prompt, task.prompt)
            prompt.dispatchEvent(new Event('input', { bubbles: true }))
          } else if (!document.execCommand('insertText', false, task.prompt)) {
            throw new Error('未能自动填写，请复制研究要求到输入框，发送后点重试')
          }
        } else {
          const root = prompt.closest('form, [data-testid="composer"]') || prompt.parentElement
          const buttons = [...root.querySelectorAll('button'), ...document.querySelectorAll('button[data-testid="send-button"], button#composer-submit-button')]
          const button = buttons.find(b => {
            const label = [b.dataset.testid, b.getAttribute('aria-label'), b.title, b.textContent].join(' ')
            return b.getClientRects().length && !b.disabled && b.getAttribute('aria-disabled') !== 'true' &&
              /\bsend\b|发送/i.test(label) && !/voice|stop|语音|停止/i.test(label)
          })
          if (button) {
            if (!await stillActive(true)) return false
            if (button.isConnected && normalize(prompt.value ?? prompt.innerText) === normalize(task.prompt)) {
              clicked = true
              button.click()
            }
          }
        }
      }
      await sleep(400)
    }
    throw new Error(clicked ? '未确认消息已发出，请检查对话后点重试' : foundEditor ?
      '未能自动发送，请检查输入框，手动发送研究要求后点重试' :
      '未找到可编辑的输入框，请复制研究要求到当前对话，发送后点重试')
  }

  async function run() {
    if (busy) return
    busy = true
    try {
      task = await send('OPEN', { id: launchId })
      if (task.done) { status(task.status === 'CANCELLED' ? '任务已取消' : '此任务已处理，可返回工作台查看'); panel.querySelector('details')?.remove(); return }
      if (!task.id) return
      if (!task.sent && !taskTurn() && location.pathname === '/' && !document.querySelector('[data-message-author-role]')) {
        status('正在准备研究要求，请保持此页打开')
        offerPrompt()
        if (!await submit()) return
      }
      await send('PROGRESS', { id: task.id, stage: 'WAIT_REPLY' })
      status('等待本次研究的完整回复；若输入框仍有研究草稿，请点击发送')
      const deadline = Date.now() + 12 * 60000
      let previous = ''
      while (Date.now() < deadline) {
        await sleep(1100)
        if (!await stillActive()) return
        if (document.querySelector('[data-testid="stop-button"],button[aria-label="Stop streaming"]')) continue
        const result = submittedAnswer()
        if (!result) continue
        const snapshot = JSON.stringify(result)
        if (previous !== snapshot) { previous = snapshot; continue }
        const saved = await send('REPLY', { id: task.id, reply: result })
        status(saved.status === 'CANCELLED' ? '任务已取消，已停止处理' : saved.status === 'DISPATCHED' ? '研究已回传，试采任务已建立' : '研究已回传，结果已保存')
        return
      }
      throw new Error('尚未收到含任务编号的完整 JSON。检查原对话，或从工作台重新打开研究')
    } catch (e) {
      if (task?.id) await send('PROGRESS', { id: task.id, stage: 'RECOVERY' }).catch(() => {})
      if (launchId || task?.id) status(e.message, true)
    } finally { busy = false }
  }
  if (!document.body) await new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }))
  await run()
})()
