(function () {
  const PANEL_ID = 'rgt-selection-panel'
  const PANEL_VERSION = '1.7.14'
  const STATUS_STUCK_MS = 45000
  const LOG_LIMIT = 300
  const PROGRESS_HEARTBEAT_MS = 25000
  const START_IDLE_MS = 120000
  const REPLY_IDLE_MS = 180000
  const STUCK_REFRESH_MS = 90000
  const MAX_WAIT_MS = 12 * 60 * 1000
  const SUBMISSION_KEY = 'rgt_selection_submission'
  const REFRESHED_KEY_PREFIX = 'rgt_sel_refreshed:'
  let running = false
  let activeTask = null
  let lastSubmission = null
  let preparedTaskKey = ''
  let fillScheduled = false
  let selectionPaused = false
  let statusPhase = ''
  let lastStatusText = ''
  let lastStatusAt = 0
  let recoverRequestedFor = ''
  let panelCollapsed = false
  let lastTaskMeta = ''
  let lastProgress = null
  let retryUnsentArmedFor = ''
  let retryUnsentRequested = false
  const runLogs = []

  function taskKey(task) {
    if (!task?.batchId) return ''
    return String(task.batchId || '') + ':' + String(task.createdAt || '')
  }

  function resolveSubmission(task, localSubmission) {
    if (Object.prototype.hasOwnProperty.call(task || {}, 'submissionState')) {
      if (task.submissionState === 'submitted' || localSubmission?.state === 'submitted') {
        return { key: taskKey(task), state: 'submitted' }
      }
      if (task.submissionState === 'attempted') {
        return localSubmission || { key: taskKey(task), state: 'attempted' }
      }
      if (task.submissionState === '') return null
    }
    if (localSubmission) return localSubmission
    return task?.submissionState
      ? { key: taskKey(task), state: task.submissionState }
      : null
  }

  function readSubmission(task) {
    const key = taskKey(task)
    let marker = lastSubmission
    if (!marker) {
      try {
        marker = JSON.parse(sessionStorage.getItem(SUBMISSION_KEY) || 'null')
      } catch (_) {
        marker = null
      }
    }
    if (key && marker?.key === key) return marker
    const state = task?.submissionState
    return key && ['attempted', 'submitted', 'applied'].includes(state) ? { key, state } : null
  }

  function recordSubmission(task, state) {
    const key = taskKey(task)
    if (!key) return
    lastSubmission = { key, state }
    try {
      sessionStorage.setItem(SUBMISSION_KEY, JSON.stringify(lastSubmission))
    } catch (_) {
      // Keep the in-page record when browser storage is unavailable.
    }
  }

  function reportSubmitted(task, uncertain) {
    try {
      chrome.runtime.sendMessage({
        type: 'RGT_SELECTION_SUBMITTED',
        batchId: task.batchId,
        createdAt: task.createdAt,
        uncertain,
        conversationUrl: selectionConversationUrl()
      }, () => void chrome.runtime.lastError)
    } catch (_) {
      // The submission marker is still available after reconnecting.
    }
  }

  function selectionConversationUrl() {
    return /^\/c\/[a-z0-9-]+\/?$/i.test(location.pathname) ? location.origin + location.pathname : undefined
  }

  function reportProgress(task, phase, message, parsedCount = 0) {
    if (!task?.runId) return
    const conversationUrl = selectionConversationUrl()
    const signature = JSON.stringify([taskKey(task), phase, parsedCount, conversationUrl, message])
    const now = Date.now()
    if (lastProgress?.signature === signature && now - lastProgress.at < PROGRESS_HEARTBEAT_MS) return
    lastProgress = { signature, at: now, phase, message, parsedCount }
    try {
      chrome.runtime.sendMessage({
        type: 'RGT_SELECTION_PROGRESS',
        batchId: task.batchId,
        createdAt: task.createdAt,
        phase,
        message,
        parsedCount,
        expectedCount: expectedItemCount(task),
        conversationUrl
      }, () => void chrome.runtime.lastError)
    } catch (_) {
      // Keep monitoring the reply if Chrome temporarily disconnects the channel.
    }
  }

  function claimSend(task) {
    return new Promise(resolve => {
      try {
        chrome.runtime.sendMessage({
          type: 'RGT_SELECTION_CLAIM_SEND',
          batchId: task.batchId,
          createdAt: task.createdAt
        }, response => resolve(chrome.runtime.lastError ? null : response))
      } catch (_) {
        resolve(null)
      }
    })
  }

  function formatErr(e) {
    if (e == null) return 'unknown'
    if (typeof e === 'string') return e
    const name = e.name || e.constructor?.name || 'Error'
    const msg = e.message || String(e)
    const code = e.code != null ? ` code=${e.code}` : ''
    return `${name}: ${msg}${code}`
  }

  function pad2(n) {
    return String(n).padStart(2, '0')
  }

  function timeLabel(ts) {
    const d = new Date(ts || Date.now())
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
  }

  function pushLog(level, phase, text) {
    const entry = {
      ts: Date.now(),
      level: level || 'info',
      phase: phase || statusPhase || '',
      text: String(text || '')
    }
    runLogs.push(entry)
    while (runLogs.length > LOG_LIMIT) runLogs.shift()
  }

  function buildLogText() {
    const lines = [
      'RGT 选品评级日志',
      `version=${PANEL_VERSION}`,
      `time=${new Date().toISOString()}`,
      `href=${location.href}`,
      `title=${document.title || ''}`,
      `paused=${selectionPaused ? 'Y' : 'N'}`,
      `phase=${statusPhase || '-'}`,
      `lastStatus=${lastStatusText || '-'}`,
      `task=${lastTaskMeta || '-'}`,
      `ua=${navigator.userAgent}`,
      '---'
    ]
    for (const row of runLogs) {
      const tag = row.phase ? `[${row.phase}] ` : ''
      const lvl = row.level === 'warn' || row.level === 'error' ? `[${row.level}] ` : ''
      lines.push(`[${timeLabel(row.ts)}] ${lvl}${tag}${row.text}`)
    }
    return lines.join('\n')
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text)
        return true
      }
    } catch (_) {
      /* fallback below */
    }
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.setAttribute('readonly', '')
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0'
      document.body.appendChild(ta)
      ta.select()
      const ok = document.execCommand('copy')
      ta.remove()
      return !!ok
    } catch (_) {
      return false
    }
  }

  async function copyRunLogs() {
    const text = buildLogText()
    const ok = await copyText(text)
    // 不走 setStatus，避免把「复制日志」写进业务路径污染诊断
    pushLog(ok ? 'info' : 'warn', '日志', ok ? `已复制 ${runLogs.length} 条` : '复制失败')
    ensurePanel()
    const el = document.getElementById('rgt-sel-status')
    if (el) {
      el.textContent = ok ? `日志已复制（${runLogs.length} 条）` : '复制日志失败，请重试'
      el.style.color = ok ? '#15803d' : '#b91c1c'
    }
  }

  function syncCollapseUi() {
    const panel = document.getElementById(PANEL_ID)
    if (!panel) return
    panel.classList.toggle('is-collapsed', panelCollapsed)
    const btn = document.getElementById('rgt-sel-collapse')
    if (btn) {
      btn.textContent = panelCollapsed ? '展开' : '收起'
      btn.title = panelCollapsed ? '展开面板' : '收起面板'
    }
    const mini = document.getElementById('rgt-sel-mini-status')
    if (mini) mini.textContent = lastStatusText || '待命'
  }

  function onCollapseToggle() {
    panelCollapsed = !panelCollapsed
    syncCollapseUi()
  }

  function ensurePanel() {
    let panel = document.getElementById(PANEL_ID)
    if (panel && !panel.querySelector('#rgt-sel-copy-log')) {
      try {
        panel.remove()
      } catch (_) {
        /* ignore */
      }
      panel = null
    }
    if (panel) return panel
    panel = document.createElement('div')
    panel.id = PANEL_ID
    panel.innerHTML = `
      <div class="rgt-sel-head">
        <div class="rgt-sel-title">选品评级</div>
        <div class="rgt-sel-head-actions">
          <button type="button" class="rgt-sel-chip" id="rgt-sel-collapse">收起</button>
        <button type="button" class="rgt-sel-pause" id="rgt-sel-pause">暂停</button>
      </div>
      </div>
      <div class="rgt-sel-mini" id="rgt-sel-mini">
        <div class="rgt-sel-mini-status" id="rgt-sel-mini-status">待命</div>
      </div>
      <div class="rgt-sel-body">
        <div class="rgt-sel-hint">自动发送矩阵并回写本批评级</div>
      <div class="rgt-sel-actions">
        <button type="button" class="rgt-sel-btn solid" id="rgt-sel-apply">检查当前回复</button>
        </div>
        <div class="rgt-sel-actions rgt-sel-actions-single">
          <button type="button" class="rgt-sel-btn ghost" id="rgt-sel-copy-log">复制日志</button>
      </div>
      <div class="rgt-sel-status" id="rgt-sel-status"></div>
      </div>
    `
    Object.assign(panel.style, {
      position: 'fixed',
      right: '18px',
      bottom: '18px',
      zIndex: '2147483646',
      width: '336px',
      padding: '12px 14px',
      borderRadius: '12px',
      background: '#ffffff',
      color: '#1e293b',
      fontFamily:
        '"Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
      boxShadow: '0 10px 28px rgba(15, 23, 42, 0.12), 0 1px 0 rgba(15, 23, 42, 0.04)',
      border: '1px solid #e2e8f0',
      fontSize: '12px',
      lineHeight: '1.45'
    })
    injectPanelStyles()
    document.documentElement.appendChild(panel)
    panel.querySelector('#rgt-sel-apply').addEventListener('click', onCheckCurrentReply)
    panel.querySelector('#rgt-sel-pause').addEventListener('click', onPauseToggle)
    panel.querySelector('#rgt-sel-collapse').addEventListener('click', onCollapseToggle)
    panel.querySelector('#rgt-sel-copy-log').addEventListener('click', () => {
      copyRunLogs()
    })
    syncPauseButton()
    syncCollapseUi()
    pushLog('info', '面板', `面板已就绪 v${PANEL_VERSION}`)
    return panel
  }

  function injectPanelStyles() {
    let style = document.getElementById('rgt-sel-style')
    if (!style) {
      style = document.createElement('style')
    style.id = 'rgt-sel-style'
      document.documentElement.appendChild(style)
    }
    style.textContent = `
      #${PANEL_ID} .rgt-sel-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        margin-bottom: 8px;
      }
      #${PANEL_ID}.is-collapsed .rgt-sel-head {
        margin-bottom: 0;
      }
      #${PANEL_ID} .rgt-sel-title {
        font-size: 14px;
        font-weight: 700;
        letter-spacing: 0.02em;
        color: #0f172a;
      }
      #${PANEL_ID} .rgt-sel-head-actions {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }
      #${PANEL_ID} .rgt-sel-body { display: block; }
      #${PANEL_ID} .rgt-sel-mini { display: none; margin-top: 6px; }
      #${PANEL_ID}.is-collapsed {
        width: 260px !important;
        padding: 10px 12px !important;
      }
      #${PANEL_ID}.is-collapsed .rgt-sel-body { display: none; }
      #${PANEL_ID}.is-collapsed .rgt-sel-mini { display: block; }
      #${PANEL_ID} .rgt-sel-mini-status {
        font-size: 11px;
        line-height: 1.4;
        color: #64748b;
        word-break: break-word;
        max-height: 2.8em;
        overflow: hidden;
      }
      #${PANEL_ID} .rgt-sel-hint {
        color: #64748b;
        font-size: 11px;
        line-height: 1.5;
        margin-bottom: 10px;
      }
      #${PANEL_ID} .rgt-sel-actions {
        display: grid;
        grid-template-columns: 1fr 1.25fr;
        gap: 8px;
        margin-bottom: 8px;
      }
      #${PANEL_ID} .rgt-sel-actions-single {
        grid-template-columns: 1fr;
        margin-bottom: 10px;
      }
      #${PANEL_ID} .rgt-sel-btn {
        height: 34px;
        border-radius: 8px;
        border: 1px solid transparent;
        cursor: pointer;
        font-size: 12px;
        font-weight: 600;
        transition: background .15s ease, border-color .15s ease, color .15s ease;
      }
      #${PANEL_ID} .rgt-sel-btn.ghost {
        background: #fff;
        color: #334155;
        border-color: #cbd5e1;
      }
      #${PANEL_ID} .rgt-sel-btn.ghost:hover {
        background: #f8fafc;
        border-color: #94a3b8;
      }
      #${PANEL_ID} .rgt-sel-btn.solid {
        background: #c62828;
        color: #fff;
        border-color: #b71c1c;
      }
      #${PANEL_ID} .rgt-sel-btn.solid:hover {
        background: #b71c1c;
      }
      #${PANEL_ID} .rgt-sel-chip,
      #${PANEL_ID} .rgt-sel-pause {
        min-width: 52px;
        height: 28px;
        padding: 0 10px;
        border-radius: 6px;
        border: 1px solid #cbd5e1;
        background: #f8fafc;
        color: #334155;
        cursor: pointer;
        font-size: 12px;
        font-weight: 600;
      }
      #${PANEL_ID} .rgt-sel-chip:hover,
      #${PANEL_ID} .rgt-sel-pause:hover {
        background: #f1f5f9;
        border-color: #94a3b8;
      }
      #${PANEL_ID} .rgt-sel-pause.is-run {
        background: #fff7ed;
        border-color: #fdba74;
        color: #9a3412;
      }
      #${PANEL_ID} .rgt-sel-pause.is-paused {
        background: #f0fdf4;
        border-color: #86efac;
        color: #166534;
      }
      #${PANEL_ID} .rgt-sel-status {
        min-height: 34px;
        padding: 8px 10px;
        border-radius: 8px;
        background: #f8fafc;
        border: 1px solid #e2e8f0;
        color: #15803d;
        word-break: break-word;
      }
    `
  }

  function syncPauseButton() {
    const btn = document.getElementById('rgt-sel-pause')
    if (!btn) return
    btn.classList.toggle('is-run', !selectionPaused)
    btn.classList.toggle('is-paused', selectionPaused)
    btn.textContent = '任务控制'
    btn.title = '回到 RGT 候选数据管理任务'
  }

  function setSelectionPausedLocal(paused) {
    selectionPaused = !!paused
    syncPauseButton()
  }

  function onPauseToggle() {
    setStatus('请回到 RGT「候选数据」查看进度并暂停或继续', true)
  }

  function applySuccessStatus(updated, total, completed) {
    if (completed) {
      setStatus(`回写成功：${updated}/${total} 条。本次自动选品已完成。`, true, '回写')
      return
    }
    if (selectionPaused) {
      setStatus(
        `回写成功：${updated}/${total} 条。任务已暂停，可在 RGT 继续。`,
        true
      )
      return
    }
    setStatus(`回写成功：${updated}/${total} 条。已回写，自动进入下一组…`, true)
  }

  function setStatus(text, ok, phase) {
    ensurePanel()
    const el = document.getElementById('rgt-sel-status')
    if (!el) return
    if (phase) statusPhase = phase
    const prefix = statusPhase ? `[${statusPhase}] ` : ''
    const full = prefix + (text || '')
    el.textContent = full
    el.style.color = ok === false ? '#b91c1c' : '#15803d'
    const mini = document.getElementById('rgt-sel-mini-status')
    if (mini) mini.textContent = full || '待命'
    if (full !== lastStatusText) {
      lastStatusText = full
      lastStatusAt = Date.now()
      pushLog(ok === false ? 'warn' : 'info', statusPhase || '', text || '')
    }
  }

  function statusStuck() {
    return !!(lastStatusText && Date.now() - lastStatusAt >= STATUS_STUCK_MS)
  }

  function requestRecover(reason, task) {
    const key = taskKey(task) || 'anon'
    if (recoverRequestedFor === key) {
      pushLog('warn', '恢复', `跳过重复恢复 reason=${reason || 'recover'} key=${key}`)
      return Promise.resolve({ ok: false, skipped: true })
    }
    recoverRequestedFor = key
    pushLog('warn', '恢复', `请求刷新 reason=${reason || 'recover'} key=${key} ${diagnoseReply()}`)
    setStatus(`页面卡住，正在刷新重试…（${reason || 'recover'}）`, false, '恢复')
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(
          {
            type: 'RGT_SELECTION_RECOVER',
            reason: reason || 'stuck',
            batchId: (task && task.batchId) || '',
            createdAt: (task && task.createdAt) || 0
          },
          (resp) => {
            if (chrome.runtime.lastError) {
              resolve({ ok: false, error: chrome.runtime.lastError.message })
              return
            }
            resolve(resp || { ok: false })
          }
        )
      } catch (e) {
        resolve({ ok: false, error: e.message || String(e) })
      }
    })
  }

  function detectBlockers() {
    const href = String(location.href || '').toLowerCase()
    const title = String(document.title || '').toLowerCase()
    const bodyText = String((document.body && document.body.innerText) || '').slice(0, 4000).toLowerCase()
    const noticeText = [...document.querySelectorAll('[role="alert"], [role="alertdialog"], [aria-modal="true"]')]
      .filter(el => el.getClientRects().length > 0)
      .map(el => el.innerText || '')
      .join(' ')
    const pageText = `${title} ${noticeText} ${bodyText}`
    // Chrome 错误页 / 网络不可达（ERR_CONNECTION_CLOSED 等）
    if (
      /^chrome-error:\/\//i.test(href) ||
      /chromewebdata/i.test(href) ||
      /无法访问此网站|this site can['’]?t be reached|意外终止了连接|err_connection_|err_name_not_resolved|err_tunnel|err_timed_out|err_proxy|err_ssl|err_cert|err_network_changed|dns_probe/i.test(
        pageText
      )
    ) {
      return 'ChatGPT 网络不可达，请检查代理/VPN 后继续选品'
    }
    if (/\/auth\/|\/login|accounts\.google|cloudflare|challenge|cdn-cgi\/challenge/i.test(href)) {
      return 'ChatGPT 需要登录或验证'
    }
    if (/just a moment|checking your browser|attention required|access denied|验证一下|登录以继续|log in to continue/i.test(pageText)) {
      return 'ChatGPT 需要登录或验证'
    }
    if (/unusual activity|too many requests|rate limit|容量已满|达到.*上限|暂时无法/i.test(noticeText || pageText)) {
      return 'ChatGPT 暂时限制提交，请稍后继续'
    }
    return ''
  }

  /**
   * @returns {Promise<'ready'|'blocked'|'no_composer'|'still_generating'>}
   */
  async function waitPageReady() {
    const composerDeadline = Date.now() + 20000
    while (Date.now() < composerDeadline) {
      if (detectBlockers()) return 'blocked'
      if (findComposer()) break
      setStatus('等待输入框出现…', true, '就绪')
      await sleep(400)
    }
    if (!findComposer()) {
      return 'no_composer'
    }

    const genDeadline = Date.now() + 60000
    while (isAssistantStillGenerating() && Date.now() < genDeadline) {
      setStatus('等待上轮生成结束（Stop 消失）…', true, '就绪')
      if (statusStuck()) return 'still_generating'
      await sleep(800)
    }
    if (isAssistantStillGenerating()) return 'still_generating'

    setStatus('页面就绪', true, '就绪')
    return 'ready'
  }

  function getTaskOnce(observeOnly = false) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ type: 'RGT_SELECTION_GET_TASK', observeOnly }, (resp) => {
          const err = chrome.runtime.lastError
          if (err) {
            resolve(null)
            return
          }
          const task = resp?.task || null
          if (task && typeof resp.paused === 'boolean') setSelectionPausedLocal(resp.paused)
          resolve(task)
        })
      } catch (_) {
        resolve(null)
      }
    })
  }

  /** Pull full task from background memory (not session — avoids large PNG quota loss). */
  async function getTask(retries, observeOnly = false) {
    const n = retries == null ? 1 : retries
    for (let i = 0; i < n; i++) {
      const task = await getTaskOnce(observeOnly)
      if (task && (task.prompt || task.observeOnly)) return task
      if (i < n - 1) await sleep(300)
    }
    return null
  }

  function findComposer() {
    const candidates = [
      ...document.querySelectorAll('#prompt-textarea[contenteditable="true"], textarea#prompt-textarea'),
      ...document.querySelectorAll('main form [contenteditable="true"], main form textarea'),
      ...document.querySelectorAll('[class*="composer"] [contenteditable="true"], [class*="composer"] textarea')
    ]
    for (const el of candidates) {
      if (!el || el.offsetParent === null) continue
      const rect = el.getBoundingClientRect()
      if (rect.width < 80 || rect.height < 20) continue
      return el
    }
    return null
  }

  function dataUrlToBlob(dataUrl) {
    const parts = String(dataUrl || '').split(',')
    if (parts.length < 2) return null
    const meta = parts[0]
    const b64 = parts[1]
    const mimeMatch = /data:([^;]+)/.exec(meta)
    const mime = (mimeMatch && mimeMatch[1]) || 'image/png'
    const binary = atob(b64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return new Blob([bytes], { type: mime })
  }

  async function insertPrompt(composer, prompt) {
    composer.focus()
    if (composer.tagName === 'TEXTAREA' || composer.tagName === 'INPUT') {
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(composer), 'value')?.set
      if (setter) setter.call(composer, prompt)
      else composer.value = prompt
      composer.dispatchEvent(new Event('input', { bubbles: true }))
      return
    }
    // ProseMirror / contenteditable
    const sel = window.getSelection()
    const range = document.createRange()
    range.selectNodeContents(composer)
    sel.removeAllRanges()
    sel.addRange(range)
    const ok = document.execCommand('insertText', false, prompt)
    if (!ok) {
      composer.textContent = prompt
      composer.dispatchEvent(new InputEvent('input', { bubbles: true, data: prompt }))
    }
  }

  function buttonLabel(b) {
    return (
      (b.getAttribute('aria-label') || '') +
      ' ' +
      (b.getAttribute('data-testid') || '') +
      ' ' +
      (b.textContent || '')
    ).toLowerCase()
  }

  function findSendOrRunButton(allowDisabled) {
    const root = composerRoot()
    if (!findComposer() || !root) return null
    const buttons = [...root.querySelectorAll('button'), ...document.querySelectorAll('button[data-testid="send-button"], button#composer-submit-button')]
    const seen = new Set()
    const scored = []
    for (const b of buttons) {
      if (seen.has(b)) continue
      seen.add(b)
      if (!allowDisabled && (b.disabled || b.getAttribute('aria-disabled') === 'true')) continue
      const label = buttonLabel(b)
      const rect = b.getBoundingClientRect()
      if (rect.width < 8 || rect.height < 8) continue
      let score = 0
      if (/\b(send|run)\b|发送|运行/i.test(label) && !/stop|voice|停止|语音/i.test(label)) score += 2
      if (b.matches('[data-testid="send-button"], #composer-submit-button') && score) score += 3
      if (score > 0) scored.push({ b, score })
    }
    scored.sort((a, b) => b.score - a.score)
    return scored.length ? scored[0].b : null
  }

  /** Composer form / footer only — never the conversation transcript. */
  function composerRoot() {
    const composer = findComposer()
    if (!composer) return document.body
    const form = composer.closest('form')
    if (form) return form
    const scoped =
      composer.closest('[class*="composer"]') ||
      composer.closest('[class*="Composer"]') ||
      composer.closest('div[class*="bottom"]') ||
      composer.parentElement
    if (scoped && !scoped.querySelector('[data-message-author-role]')) return scoped
    // Walk up until we leave the message list
    let el = composer.parentElement
    for (let i = 0; i < 8 && el; i++) {
      if (el.matches && el.matches('form')) return el
      if (el.querySelector && el.querySelector('[data-message-author-role]')) {
        el = el.parentElement
        continue
      }
      const cls = (el.className && String(el.className)) || ''
      if (/composer|prompt|footer|bottom/i.test(cls)) return el
      el = el.parentElement
    }
    return composer.parentElement || document.body
  }

  function isInConversationThread(el) {
    return !!(el && el.closest && el.closest('[data-message-author-role]'))
  }

  function attachmentRegionRoots() {
    const root = composerRoot()
    const scoped = [
      ...root.querySelectorAll(
        '[data-testid*="file"], [data-testid*="upload"], [class*="attachment"], [class*="thumbnail"], [class*="Upload"], [class*="upload"]'
      )
    ].filter((el) => !isInConversationThread(el))
    return scoped.length ? scoped : [root]
  }

  function listPreviewImages() {
    const root = composerRoot()
    const imgSel =
      'img, figure img, [data-testid*="upload"] img, [data-testid*="file"] img, [class*="Upload"] img, [class*="upload"] img'
    return [...root.querySelectorAll(imgSel)].filter((img) => {
      if (img.tagName !== 'IMG' || isInConversationThread(img)) return false
      const rect = img.getBoundingClientRect()
      if (rect.width < 20 || rect.height < 20) return false
      const src = img.currentSrc || img.src || ''
      return (
        src.startsWith('blob:') ||
        src.startsWith('data:') ||
        /oaiusercontent|attachment|file|upload/i.test(src) ||
        !!img.closest(
          '[data-testid*="file"], [data-testid*="upload"], [class*="attachment"], [class*="thumbnail"], [class*="file-"], [class*="Upload"], [class*="upload"], [aria-label*="Remove"], [aria-label*="移除"]'
        )
      )
    })
  }

  function listAttachmentChips() {
    const root = composerRoot()
    return [
      ...root.querySelectorAll(
        '[data-testid*="file"], [data-testid*="upload"], [class*="attachment"], [class*="Upload"], [class*="upload"], button, [role="button"]'
      )
    ].filter((el) => {
        if (isInConversationThread(el)) return false
        const label = buttonLabel(el)
      const aria = (el.getAttribute('aria-label') || '').toLowerCase()
      return /remove|删除|移除|remove file|移除文件|attachment|file chip|uploaded|upload/i.test(
        `${label} ${aria}`
      )
    })
  }

  /** 门闸只用真实预览图，不再把 chip 当成已挂图 */
  function countAttachmentImages() {
    return listPreviewImages()
  }

  function previewDecodedSync(imgs = listPreviewImages()) {
    if (!imgs.length) return 0
    let n = 0
    for (const img of imgs) {
      if (img.complete && img.naturalWidth >= 2) n++
    }
    return n
  }

  function previewLayoutSignature(imgs = listPreviewImages()) {
    return imgs
      .map((img) => {
        const r = img.getBoundingClientRect()
        return `${Math.round(r.width)}x${Math.round(r.height)}@${Math.round(r.left)},${Math.round(r.top)}`
      })
      .join('|')
  }

  function previewLayoutOk(imgs = listPreviewImages()) {
    if (!imgs.length) return false
    for (const img of imgs) {
      const r = img.getBoundingClientRect()
      if (r.width < 20 || r.height < 20) return false
      if (!img.complete || img.naturalWidth < 2) return false
    }
    return true
  }

  async function decodePreviewImages(imgs = listPreviewImages()) {
    if (!imgs.length) return false
    for (const img of imgs) {
      if (!img.complete || img.naturalWidth < 2) return false
      if (typeof img.decode === 'function') {
        try {
          await img.decode()
        } catch (_) {
          if (!img.complete || img.naturalWidth < 2) return false
        }
      }
    }
    return true
  }

  function hasUploadSpinner() {
    const roots = attachmentRegionRoots()
    for (const root of roots) {
    const spinners = root.querySelectorAll(
        '[aria-busy="true"], svg.animate-spin, [data-testid*="loading"], [class*="Spinner"], [class*="spinner"]'
    )
    for (const el of spinners) {
      if (isInConversationThread(el)) continue
      const rect = el.getBoundingClientRect()
      if (rect.width > 4 && rect.height > 4) return true
      }
    }
    return false
  }

  function diagnoseAttach() {
    const imgs = listPreviewImages()
    const chips = listAttachmentChips().length
    const decoded = previewDecodedSync(imgs)
    const spin = hasUploadSpinner()
    const btn = findSendOrRunButton(true)
    const sendOk = !!(btn && !btn.disabled)
    return `预览img=${imgs.length} chip=${chips} decoded=${decoded} spin=${spin ? 'Y' : 'N'} 发送钮=${sendOk ? '可用' : '未就绪'}`
  }

  function attachmentPresent(minCount) {
    const need = Math.max(1, minCount || 1)
    const imgs = listPreviewImages()
    return imgs.length >= need && previewLayoutOk(imgs) && !hasUploadSpinner()
  }

  async function clickOneAttachmentRemove() {
    const root = composerRoot()
    if (!root) return false
    const removeBtns = [...root.querySelectorAll('button, [role="button"]')].filter((el) => {
      if (isInConversationThread(el)) return false
      const aria = (el.getAttribute('aria-label') || '').toLowerCase()
      const label = buttonLabel(el)
      return /remove|删除|移除|remove file|移除文件/.test(`${label} ${aria}`)
    })
    if (!removeBtns.length) return false
    removeBtns[0].click()
    await sleep(200)
    return true
  }

  function attachmentsEmpty() {
    return listPreviewImages().length === 0 && listAttachmentChips().length === 0
  }

  /** 多挂的矩阵图裁到 need 张，顺带压掉多余 chip */
  async function trimPreviewImagesTo(need) {
    const want = Math.max(0, Number(need) || 0)
    for (let i = 0; i < 20; i++) {
      const imgs = listPreviewImages().length
      const chips = listAttachmentChips().length
      if (imgs <= want && chips <= Math.max(want, imgs)) return imgs <= want
      pushLog('warn', '挂图', `预览过多 img=${imgs} chip=${chips}→${want}，正在移除多余附件`)
      if (!(await clickOneAttachmentRemove())) break
    }
    return listPreviewImages().length <= want
  }

  async function clearComposerDraft() {
    for (let round = 0; round < 20; round++) {
      if (attachmentsEmpty()) break
      if (!(await clickOneAttachmentRemove())) {
        // 点不到 remove 时稍等再判，避免 chip 动画未就绪
        await sleep(250)
        if (attachmentsEmpty()) break
        if (!(await clickOneAttachmentRemove())) break
      }
    }
    if (!attachmentsEmpty()) {
      pushLog('warn', '挂图', `清空附件未彻底 ${diagnoseAttach()}`)
    }
    const composer = findComposer()
    if (!composer) return attachmentsEmpty()
    composer.focus()
    if (composer.tagName === 'TEXTAREA' || composer.tagName === 'INPUT') {
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(composer), 'value')?.set
      if (setter) setter.call(composer, '')
      else composer.value = ''
      composer.dispatchEvent(new Event('input', { bubbles: true }))
    } else {
      const sel = window.getSelection()
      const range = document.createRange()
      range.selectNodeContents(composer)
      sel.removeAllRanges()
      sel.addRange(range)
      if (!document.execCommand('delete', false)) {
        composer.textContent = ''
        composer.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContent' }))
      }
    }
    await sleep(200)
    return attachmentsEmpty()
  }

  async function previewReady(need) {
    const want = Math.max(1, Number(need) || 1)
    if (listPreviewImages().length > want || listAttachmentChips().length > want) {
      await trimPreviewImagesTo(want)
    }
    const imgs = listPreviewImages()
    if (imgs.length !== want) return false
    if (hasUploadSpinner()) return false
    if (!previewLayoutOk(imgs)) return false
    return decodePreviewImages(imgs)
  }

  async function waitPreviewReady(minCount, timeoutMs) {
    const need = Math.max(1, minCount || 1)
    const deadline = Date.now() + (timeoutMs || 12000)
    let last = ''
    let stableSig = ''
    let stableHits = 0
    while (Date.now() < deadline) {
      const msg = `等待附件预览… ${diagnoseAttach()}`
      if (msg !== last) {
        setStatus(msg, true, '挂图')
        last = msg
      }
      if (listPreviewImages().length > need || listAttachmentChips().length > need) {
        await trimPreviewImagesTo(need)
        stableSig = ''
        stableHits = 0
        await sleep(150)
        continue
      }
      const imgs = listPreviewImages()
      if (imgs.length >= need && !hasUploadSpinner() && previewLayoutOk(imgs.slice(0, need))) {
        const target = imgs.slice(0, need)
        const sig = previewLayoutSignature(target)
        if (sig && sig === stableSig) stableHits++
        else {
          stableSig = sig
          stableHits = 1
        }
        if (stableHits >= 3 && (await decodePreviewImages(target))) {
          if (listPreviewImages().length > need) await trimPreviewImagesTo(need)
          pushLog('info', '挂图', `预览已显示并稳定 ${diagnoseAttach()}`)
          return listPreviewImages().length === need
        }
      } else {
        stableSig = ''
        stableHits = 0
      }
      await sleep(150)
    }
    if (listPreviewImages().length > need) await trimPreviewImagesTo(need)
    const ok = await previewReady(need)
    if (!ok) pushLog('warn', '挂图', `等待预览超时 ${diagnoseAttach()}`)
    return ok
  }

  async function waitAttachmentPresent(minCount, timeoutMs) {
    return waitPreviewReady(minCount, timeoutMs)
  }

  async function isSendVisuallyReady(imageCount) {
    const need = Math.max(1, Number(imageCount) || 1)
    if (listPreviewImages().length > need || listAttachmentChips().length > need) {
      await trimPreviewImagesTo(need)
    }
    if (!findSendOrRunButton(false) || hasUploadSpinner()) return false
    const imgs = listPreviewImages()
    if (imgs.length !== need || !previewLayoutOk(imgs)) return false
    return decodePreviewImages(imgs)
  }

  async function waitSendEnabled(timeoutMs, imageCount) {
    const need = Math.max(1, Number(imageCount) || 1)
    await trimPreviewImagesTo(need)
    const deadline = Date.now() + (timeoutMs || 30000)
    let last = ''
    let readyAt = null
    while (Date.now() < deadline) {
      if (detectBlockers()) return false
      if (listPreviewImages().length > need || listAttachmentChips().length > need) {
        await trimPreviewImagesTo(need)
        readyAt = null
      }
      const ok = await isSendVisuallyReady(need)
      const msg = ok
        ? `发送钮就绪，确认中… ${diagnoseAttach()}`
        : `等待发送/运行可用… ${diagnoseAttach()}`
      if (msg !== last) {
        setStatus(msg, true, '发送')
        pushLog('info', '发送', msg)
        last = msg
      }
      if (ok) {
        readyAt ??= Date.now()
        if (Date.now() - readyAt >= 350) {
          pushLog('info', '发送', `预览与发送钮已稳定，短顿后点击 ${diagnoseAttach()}`)
          await sleep(1500)
          return true
        }
        await sleep(50)
      } else {
        readyAt = null
        await sleep(200)
      }
    }
    await trimPreviewImagesTo(need)
    const lastChance = (await isSendVisuallyReady(need)) && !detectBlockers()
    if (lastChance) {
      pushLog('info', '发送', `超时末次仍就绪，短顿后继续发送 ${diagnoseAttach()}`)
      await sleep(1500)
      return true
    }
    pushLog('warn', '发送', `等待发送超时 ${diagnoseAttach()}`)
    return false
  }

  function makeFileDataTransfer(file) {
    const dt = new DataTransfer()
    dt.items.add(file)
    return dt
  }

  function dispatchDragDrop(target, file) {
    if (!target) return false
    const dt = makeFileDataTransfer(file)
    const opts = { bubbles: true, cancelable: true, dataTransfer: dt }
    for (const type of ['dragenter', 'dragover', 'drop']) {
      const ev = new DragEvent(type, opts)
      try {
        Object.defineProperty(ev, 'dataTransfer', { value: dt, configurable: true })
      } catch (_) {
        /* ignore */
      }
      target.dispatchEvent(ev)
    }
    return true
  }

  function findFileInputsNearComposer() {
    const root = composerRoot()
    const all = [...root.querySelectorAll('input[type="file"]'),
      ...document.querySelectorAll('input[type="file"][id*="upload"], input[type="file"][data-testid*="attach"]')]
    const scored = []
    for (const input of new Set(all)) {
      if (isInConversationThread(input)) continue
      const accept = (input.getAttribute('accept') || '').toLowerCase()
      const inRoot = root.contains(input)
      let score = 0
      if (inRoot) score += 3
      if (!accept || accept.includes('image') || accept.includes('*/*') || accept.includes('png')) {
        score += 2
      }
      if (score > 0) scored.push({ input, score })
    }
    scored.sort((a, b) => b.score - a.score)
    return scored.map((x) => x.input)
  }

  function assignFilesToInput(input, file) {
    input.files = makeFileDataTransfer(file).files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }

  /** 只执行一种挂图方式，然后长等预览；不在此处串联其它 method */
  async function applyAttachMethod(composer, file, method) {
    if (method === 'drop') {
      dispatchDragDrop(composer, file)
      return true
    }
    if (method === 'file') {
      const input = findFileInputsNearComposer()[0]
      if (!input) return false
      try {
        assignFilesToInput(input, file)
        return true
      } catch (error) {
        pushLog('warn', '挂图', `附件输入框：${formatErr(error)}`)
    return false
  }
    }
    if (method === 'paste') {
    try {
      composer.focus()
      const dt = makeFileDataTransfer(file)
      const evt = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt
      })
      try {
        Object.defineProperty(evt, 'clipboardData', { value: dt, configurable: true })
      } catch (_) {
        /* ignore */
      }
      composer.dispatchEvent(evt)
        return true
    } catch (e) {
        pushLog('warn', '挂图', `synth paste: ${formatErr(e)}`)
        return false
      }
    }
    return false
  }

  /**
   * 互斥挂图：每种 method 单独试；chip/img 出现后只等预览；失败先清空再试下一种。
   * @returns {{ count: number, method: string }}
   */
  async function pasteImages(composer, images) {
    if (!images || !images.length) return { count: 0, method: 'none' }
    const methods = ['drop', 'file', 'paste']
    let pasted = 0
    let method = 'none'
    for (const img of images) {
      const blob = dataUrlToBlob(img.dataUrl)
      if (!blob) continue
      const file = new File([blob], img.name || 'matrix.png', { type: img.mime || 'image/png' })
      const before = listPreviewImages().length
      const need = before + 1
      let got = false

      setStatus('正在上传矩阵图…', true, '挂图')

      if (listPreviewImages().length >= need) {
        if (await waitPreviewReady(need, 30000)) {
          pasted++
          method = method === 'none' ? 'reuse' : method
          continue
        }
        await clearComposerDraft()
      }

      for (const m of methods) {
        const live = findComposer() || composer
        if (!live) break
        // 每种 method 开始前必须干净，禁止叠 chip
        if (!attachmentsEmpty()) {
          pushLog('info', '挂图', `试 ${m} 前清空 ${diagnoseAttach()}`)
          await clearComposerDraft()
          await sleep(250)
        }
        live.focus()
        const chipsBefore = listAttachmentChips().length
        const imgsBefore = listPreviewImages().length
        const applied = await applyAttachMethod(live, file, m)
        if (!applied) continue
        await sleep(300)
        const signaled =
          listPreviewImages().length > imgsBefore ||
          listAttachmentChips().length > chipsBefore ||
          hasUploadSpinner()
        // chip/信号已出现：最多等 30s 出缩略图，绝不立刻换 method 再丢一张
        const waitMs = signaled ? 30000 : 5000
        pushLog('info', '挂图', `已触发 ${m}，等待预览… ${diagnoseAttach()}`)
        if (await waitPreviewReady(need, waitMs)) {
          pasted++
          method = m
          got = true
          break
        }
        // 仍有 chip 无 img：再宽限 8s，避免缩略图稍慢就被清空
        const chipOnly =
          listAttachmentChips().length >= need && listPreviewImages().length < need
        if (chipOnly) {
          pushLog('info', '挂图', `${m} 仍仅 chip，再宽限 8s… ${diagnoseAttach()}`)
          if (await waitPreviewReady(need, 8000)) {
            pasted++
            method = m
            got = true
            break
          }
        }
        pushLog('warn', '挂图', `${m} 未出预览，清空后换方式 ${diagnoseAttach()}`)
        await clearComposerDraft()
        await sleep(300)
      }

      if (!got) break
    }
    return { count: pasted, method }
  }

  async function attachMatrixImages(task, images) {
    reportProgress(task, 'uploading', '正在上传矩阵图')
    let attachedOk = false
    let lastMethod = 'none'
    const need = images.length
    for (let round = 1; round <= 3; round++) {
      const liveComposer = findComposer()
      if (!liveComposer) break
      // 每轮无条件清空，避免残留 chip/img 叠图
      pushLog('info', '挂图', `第 ${round}/3 轮前清空 ${diagnoseAttach()}`)
      await clearComposerDraft()
        await sleep(300)
      const composer = findComposer() || liveComposer
      composer.focus()
      pushLog('info', '挂图', `第 ${round}/3 轮上传 need=${need} ${diagnoseAttach()}`)
      const attachment = await pasteImages(composer, images)
      lastMethod = attachment.method || lastMethod
      const present =
        attachment.count === need &&
        listPreviewImages().length === need &&
        (await waitPreviewReady(need, 8000))
      if (present) {
        attachedOk = true
        pushLog('info', '挂图', `成功 method=${lastMethod} ${diagnoseAttach()}`)
        break
      }
      pushLog(
        'warn',
        '挂图',
        `第 ${round}/3 轮未就绪 count=${attachment.count}/${need} method=${attachment.method} ${diagnoseAttach()}`
      )
      if (round < 3) await sleep(1000)
    }
    if (!attachedOk) return false
    // 出图后短顿再写提示词，避免附件尚未完全落稳
    pushLog('info', '挂图', `预览就绪，短顿后写入提示词 ${diagnoseAttach()}`)
    await sleep(1000)
    await insertPrompt(findComposer(), task.prompt)
    return true
  }

  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms))
  }

  function composerText(composer = findComposer()) {
    return String(composer?.value ?? composer?.innerText ?? '').replace(/\s+/g, ' ').trim()
  }

  function hasSubmittedPrompt(task) {
    return hasObservedUserPrompt(task)
  }

  function onCheckCurrentReply() {
    const task = activeTask
    if (!task) {
      setStatus('当前页面没有选品批次，请从 RGT 自动选品进度打开 ChatGPT 对话', false)
      return
    }

    const observation = inspectSelectionReply(task)
    const composer = findComposer()
    const draftMatches = !!composer &&
      composerText(composer) === String(task.prompt || '').replace(/\s+/g, ' ').trim()
    const needImgs = task.images?.length || 0
    const attachmentsMatch = listPreviewImages().length === needImgs && attachmentPresent(needImgs)
    const sendReady = !!findSendOrRunButton(false) && !hasUploadSpinner() && attachmentsMatch
    const diagnostic = diagnoseReply(task, observation)
    pushLog('info', '检查', `手动检查发送证据 userTurn=${observation.userTurn ? 'Y' : 'N'} assistantTurn=${observation.assistantTurn ? 'Y' : 'N'} draft=${draftMatches ? 'Y' : 'N'} attachments=${attachmentsMatch ? 'Y' : 'N'} sendReady=${sendReady ? 'Y' : 'N'} ${diagnoseAttach()} ${diagnostic}`)

    if (!observation.generating && observation.parsed && jsonReadyForApply(observation.parsed, task)) {
    if (running) {
        setStatus(`已识别完整评级 ${observation.n}/${expectedItemCount(task)}，自动监控正在确认后回写`, true, '检查')
      } else {
        setStatus(`已识别完整评级 ${observation.n}/${expectedItemCount(task)}，正在检查回写…`, true, '检查')
        reportProgress(task, 'applying', '手动检查发现完整评级，正在回写', observation.n)
        void runSelection({ observeOnly: true, batchId: task.batchId, createdAt: task.createdAt })
      }
      return
    }
    if (!observation.userTurn && !observation.assistantTurn && task.submissionState === 'attempted' &&
        draftMatches && attachmentsMatch && sendReady) {
      const button = panel.querySelector('#rgt-sel-apply')
      const key = taskKey(task)
      if (retryUnsentArmedFor !== key) {
        retryUnsentArmedFor = key
        button.textContent = '确认重新发送本组'
        setStatus('未检测到 ChatGPT 已接收本组。原提示词和矩阵仍在输入框，点一次「确认重新发送本组」后才会重试。', false, '等回复')
        return
      }
      retryUnsentArmedFor = ''
      button.textContent = '检查当前回复'
      if (running) {
        retryUnsentRequested = true
        setStatus('已确认重试请求，正在核对当前消息后重新发送本组', true, '发送')
      } else {
        void retryUnsentGroup(task)
      }
      return
    }
    if (retryUnsentArmedFor) {
      retryUnsentArmedFor = ''
      const button = panel.querySelector('#rgt-sel-apply')
      if (button) button.textContent = '检查当前回复'
    }
    if (running) {
      const status = observation.generating
        ? 'ChatGPT 正在分析本组'
        : observation.parsed
          ? `已读取 ${observation.n}/${expectedItemCount(task)} 条，继续等待完整回复`
          : observation.userTurn
            ? '已确认本组提示词进入对话，继续等待 ChatGPT 回复'
            : observation.assistantTurn
              ? '已看到 ChatGPT 回复，正在检查 JSON 和批次号'
              : '尚未检测到本组对话消息，当前输入框状态已记录'
      setStatus(status, true, '等回复')
      reportProgress(task, observation.generating ? 'generating' : observation.assistantTurn ? 'partial' : 'waiting',
        status, observation.n)
      return
    }
    void runSelection({ observeOnly: true, batchId: task.batchId, createdAt: task.createdAt })
  }

  async function retryUnsentGroup(task, fromMonitor = false) {
    if ((!fromMonitor && running) || task !== activeTask || !task.runId || !task.batchId) return false
    const observation = inspectSelectionReply(task)
    const composer = findComposer()
    const draftMatches = !!composer &&
      composerText(composer) === String(task.prompt || '').replace(/\s+/g, ' ').trim()
    const needImgs = task.images?.length || 0
    const attachmentsMatch = listPreviewImages().length === needImgs && attachmentPresent(needImgs)
    const sendReady = !!findSendOrRunButton(false) && !hasUploadSpinner() && attachmentsMatch
    if (observation.userTurn || observation.assistantTurn || observation.generating ||
        !draftMatches || !attachmentsMatch || !sendReady) {
      setStatus('重新检查发现输入框或对话已变化，为避免重复发送，未重试。', false, '发送')
      return false
    }
    const wasRunning = running
    if (!wasRunning) running = true
    try {
      const response = await new Promise(resolve => {
        chrome.runtime.sendMessage({
          type: 'RGT_SELECTION_RETRY_UNSENT',
          runId: task.runId,
          batchId: task.batchId,
          createdAt: task.createdAt,
          draftMatches,
          attachmentsMatch,
          sendReady,
          userTurn: observation.userTurn,
          assistantTurn: observation.assistantTurn
        }, result => resolve(chrome.runtime.lastError ? null : result))
      })
      if (!response?.ok) {
        setStatus(response?.error || '后台未批准重试，请检查本组状态', false, '发送')
        return false
      }
      const latest = await getTaskOnce()
      const latestKey = taskKey(latest)
      if (latestKey !== taskKey(task) || selectionPaused) return
      const finalObservation = inspectSelectionReply(task)
      const finalComposer = findComposer()
      const finalDraft = !!finalComposer &&
        composerText(finalComposer) === String(task.prompt || '').replace(/\s+/g, ' ').trim()
      const finalNeed = task.images?.length || 0
      if (finalObservation.userTurn || finalObservation.assistantTurn ||
          !finalDraft || !attachmentPresent(finalNeed) ||
          listPreviewImages().length !== finalNeed) {
        setStatus('本组状态在确认时发生变化，为避免重复发送，已停止重试。', false, '发送')
        return false
      }
      const permit = await claimSend(task)
      if (!permit?.ok) {
        setStatus(permit?.error || '未取得本组重试许可', false, '发送')
        return false
      }
      recordSubmission(task, 'attempted')
      reportProgress(task, 'sending', '已确认原消息未送达，正在重试本组')
      findSendOrRunButton(false)?.click()
      reportSubmitted(task, true)
      setStatus('已请求重发，正在检测 ChatGPT 是否收到本组', true, '等回复')
      if (!fromMonitor) await waitReplyAndApply(task)
      return true
    } catch (error) {
      reportSelectionFailure(task, error.message || '确认重试失败', true)
    } finally {
      if (!wasRunning) running = false
    }
  }

  function reportSelectionFailure(task, message, submitted = false, parsedCount = 0) {
    setStatus(message, false, submitted ? '等回复' : '就绪')
    if (task?.batchId) notifyWaitTimeout(task.batchId, message, submitted, parsedCount, task.createdAt)
  }

  async function recoverBeforeSending(task, code, message) {
    reportProgress(task, 'recovering', '正在恢复 ChatGPT 页面')
    const result = await requestRecover(code, task)
    if (!result?.ok) reportSelectionFailure(task, message)
  }

  async function runSelection(request = {}) {
    if (running) return
    running = true
    fillScheduled = false
    let task
    let submitted = false
    try {
      task = await getTask(3, !!request.observeOnly)
      if (!task?.runId || (request.batchId && request.batchId !== task.batchId)) {
        if (request.observeOnly) setStatus('此页没有可检查的选品批次，请在 RGT 查看进度', false)
        return
      }
      if (request.createdAt && request.createdAt !== task.createdAt) return
      activeTask = task
      const key = taskKey(task)
      const submission = resolveSubmission(task, readSubmission(task))
      const visibleSubmission = hasSubmittedPrompt(task)
      lastTaskMeta = `batchId=${task.batchId} expected=${task.expectedCount || 0} images=${task.images?.length || 0}`
      if (submission?.state === 'applied') {
        setStatus('本组已回写', true, '回写')
        return
      }
      if (request.observeOnly && !submission && !visibleSubmission && !inspectSelectionReply(task).parsed) {
        setStatus('本组还没有发送记录，请在 RGT 查看进度', true, '就绪')
        return
      }
      if (request.observeOnly || submission || visibleSubmission) {
        submitted = true
        if (visibleSubmission && submission?.state !== 'submitted') {
          recordSubmission(task, 'submitted')
          reportSubmitted(task, false)
        }
        setStatus('正在恢复本组回复检测…', true, '等回复')
        reportProgress(task, 'recovering', '正在恢复本组回复检测')
        await waitReplyAndApply(task)
        return
      }
      if (selectionPaused) {
        setStatus('选品已暂停', true, '就绪')
        return
      }

      reportProgress(task, 'preparing', '等待 ChatGPT 输入框')
      const ready = await waitPageReady()
      if (ready === 'blocked') {
        const blocker = detectBlockers() || 'ChatGPT 需要登录或验证'
        pushLog('warn', '就绪', `block=${/网络不可达/.test(blocker) ? 'network_unreachable' : 'blocked'} ${blocker}`)
        reportSelectionFailure(task, blocker)
        return
      }
      if (ready === 'still_generating') {
        reportSelectionFailure(task, 'ChatGPT 上一条回复仍在生成，请待完成后继续')
        return
      }
      const composer = findComposer()
      if (ready === 'no_composer' || !composer) {
        await recoverBeforeSending(task, 'no_composer', '找不到 ChatGPT 输入框，请确认已登录')
        return
      }

      const images = task.images || []
      if (!images.length) {
        reportSelectionFailure(task, '本组缺少矩阵图，暂时无法发送')
        return
      }
      if (preparedTaskKey !== key) {
        if (composerText(composer) || listPreviewImages().length || listAttachmentChips().length) {
          reportSelectionFailure(task, 'ChatGPT 输入框已有草稿，请先清空后继续')
          return
        }
        const attachedOk = await attachMatrixImages(task, images)
        if (!attachedOk) {
          // 就地暂停，不 recover 刷新（避免空刷 + 丢页面）
          reportSelectionFailure(task, '矩阵图未上传成功，请检查 ChatGPT 后继续')
          return
        }
        preparedTaskKey = key
      }

      reportProgress(task, 'sending', '确认提示词和矩阵附件')
      let canSend = await waitSendEnabled(35000, images.length)
      if (!canSend && (await isSendVisuallyReady(images.length)) && !detectBlockers()) {
        pushLog('info', '发送', `末次视觉就绪，继续发送 ${diagnoseAttach()}`)
        canSend = true
      }
      if (!canSend) {
        pushLog('warn', '发送', `发送未就绪，清空草稿后重挂一轮 ${diagnoseAttach()}`)
        preparedTaskKey = ''
        await clearComposerDraft()
      await sleep(400)
        const reattached = await attachMatrixImages(task, images)
        if (!reattached) {
          reportSelectionFailure(task, detectBlockers() || '矩阵图未上传成功，请检查 ChatGPT 后继续')
          return
        }
        preparedTaskKey = key
        canSend = await waitSendEnabled(20000, images.length)
        if (!canSend && (await isSendVisuallyReady(images.length)) && !detectBlockers()) canSend = true
      }
      if (!canSend) {
        reportSelectionFailure(task, detectBlockers() || 'ChatGPT 发送按钮未就绪，当前矩阵仍保留在输入框')
        return
      }
      const current = await getTaskOnce()
      if (taskKey(current) !== key || selectionPaused) return
      const blocker = detectBlockers()
      const button = findSendOrRunButton(false)
      const promptReady = composerText() === task.prompt.replace(/\s+/g, ' ').trim()
      if (listPreviewImages().length > images.length || listAttachmentChips().length > images.length) {
        await trimPreviewImagesTo(images.length)
      }
      if (blocker || !button || !promptReady || !(await previewReady(images.length))) {
        reportSelectionFailure(task, blocker || '矩阵图或提示词未完整进入输入框，请检查后继续')
        return
      }
      reportProgress(task, 'sending', `ChatGPT 已就绪，${images.length}/${images.length} 张矩阵附件可发送`)

      const permit = await claimSend(task)
      if (!permit?.ok) {
        const latest = await getTaskOnce()
        if (taskKey(latest) === key && readSubmission(latest)) await waitReplyAndApply(latest)
        else if (!selectionPaused && taskKey(latest) === key && !permit?.paused) {
          reportSelectionFailure(task, permit?.error || '未取得本组发送许可，请在 RGT 查看进度')
        }
        return
      }
      recordSubmission(task, 'attempted')
      submitted = true
      button.click()
      reportSubmitted(task, true)
      setStatus('已请求发送，正在检测 ChatGPT 是否收到本组', true, '等回复')
      await waitReplyAndApply(task)
    } catch (error) {
      reportSelectionFailure(task, error.message || '处理矩阵时发生错误', submitted)
    } finally {
      running = false
    }
  }

  function isAssistantStillGenerating() {
    const buttons = [...document.querySelectorAll('button, [role="button"]')]
    for (const b of buttons) {
      const testId = (b.getAttribute('data-testid') || '').toLowerCase()
      const aria = (b.getAttribute('aria-label') || '').toLowerCase()
      const text = (b.textContent || '').trim().toLowerCase()
      // 只认明确「停止生成」控件；禁止单独匹配「停止」（会误伤侧栏/菜单）
      const hit =
        testId.includes('composer-stop') ||
        testId === 'stop-button' ||
        /composer.*stop|stop-button|stop-generating/.test(testId) ||
        aria.includes('stop generating') ||
        aria.includes('stop streaming') ||
        aria.includes('stop response') ||
        aria === 'stop' ||
        aria.includes('停止生成') ||
        aria.includes('停止响应') ||
        text === 'stop' ||
        text === '停止生成'
      if (!hit) continue
      const rect = b.getBoundingClientRect()
      if (rect.width > 4 && rect.height > 4 && !b.disabled) return true
    }
    // Streaming cursor / result streaming markers
    if (
      [...document.querySelectorAll(
        [
          '[data-testid*="streaming"]',
          '.result-streaming',
          '[aria-busy="true"][data-message-author-role="assistant"]',
          '[data-message-author-role="assistant"][data-is-streaming="true"]',
          '[data-testid="conversation-turn-streaming"]'
        ].join(', ')
      )].some(el => {
        if (el.closest('[hidden], [aria-hidden="true"], [inert]')) return false
        const rect = el.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility === 'visible'
      })
    ) {
      return true
    }
    return false
  }

  const TURN_SELECTOR = [
    '[data-message-author-role]', '[data-turn]', '[data-testid^="conversation-turn"]',
    '[data-testid="user-message"]', '[data-testid="assistant-message"]',
    '[data-role="user"]', '[data-role="assistant"]', '[data-author="user"]',
    '[data-author="assistant"]', '[class*="agent-turn"]', 'article', 'section'
  ].join(', ')
  const FORMATTED_REPLY_SELECTOR = 'pre, [role="code"], .markdown, .prose, [data-message-content], [data-testid="message-content"]'
  const MAX_REPLY_TEXT = 120000
  const EXCLUDED_REPLY_SELECTOR = [
    '#prompt-textarea', '#rgt-selection-panel', 'form', 'nav', 'aside', 'header',
    '[role="dialog"]', '[role="alert"]', '[hidden]', '[aria-hidden="true"]', '[inert]'
  ].join(', ')

  function normalizeJsonText(text) {
    const source = text.replace(/&(?:quot|#34|#x22);/gi, '"').replace(/&nbsp;|\u00A0/g, ' ')
    const punctuation = { '｛': '{', '｝': '}', '［': '[', '］': ']', '：': ':', '，': ',' }
    let quote = ''
    let escaped = false
    let output = ''
    for (let i = 0; i < source.length; i++) {
      const ch = source[i]
      if (quote) {
        if (escaped) escaped = false
        else if (ch === '\\') escaped = true
        else if (ch === quote || (quote === '”' && ch === '“')) {
          output += '"'
          quote = ''
          continue
        } else if (ch === '"' && quote === '”') {
          output += '\\"'
          continue
        }
        output += ch
      } else if (ch === '"' || ch === '“' || ch === '”' || ch === '＂') {
        quote = ch === '"' ? '"' : ch === '＂' ? '＂' : '”'
        output += '"'
      } else {
        const token = punctuation[ch] || ch
        if (ch === '\\' && /[\r\n]/.test(source[i + 1] || '')) continue
        if (token === ',' && /^\s*[}\]｝］]/.test(source.slice(i + 1, i + 256))) continue
        output += token
      }
    }
    return output
  }

  function isPromptExampleJson(obj) {
    return obj?.items?.length === 1 && Number(obj.items[0]?.id) === 0
  }

  function looksLikeRealItemsJson(obj) {
    return !!(obj && Array.isArray(obj.items) && obj.items.length && !isPromptExampleJson(obj))
  }

  function tryParseItemsObject(text) {
    try {
      const obj = JSON.parse(text)
      const items = obj?.items ?? obj?.results
      if (Array.isArray(items) && items.length && typeof obj.batchId === 'string') {
        return { batchId: obj.batchId.trim(), items: items.map(normalizeReplyItem) }
      }
    } catch {
      // Streamed text can end before the JSON is complete.
    }
    return null
  }

  function extractAllJsonCandidates(text) {
    const raw = String(text || '').slice(-MAX_REPLY_TEXT)
    const found = new Map()
    for (const candidate of new Set([raw, normalizeJsonText(raw)])) {
      if (!/"(?:batchId|items|results)"\s*:/.test(candidate)) continue
      for (const match of candidate.matchAll(/\{\s*"[^"\r\n]+"\s*:/g)) {
        const start = match.index
        let depth = 0
        let quoted = false
        let escaped = false
        for (let i = start; i < candidate.length; i++) {
          const ch = candidate[i]
          if (quoted) {
            if (escaped) escaped = false
            else if (ch === '\\') escaped = true
            else if (ch === '"') quoted = false
          } else if (ch === '"') {
            quoted = true
          } else if (ch === '{') {
            depth++
          } else if (ch === '}' && --depth === 0) {
            const obj = tryParseItemsObject(candidate.slice(start, i + 1))
            if (obj && !isPromptExampleJson(obj)) found.set(jsonFingerprint(obj), obj)
            break
          }
        }
      }
      // Preserve raw wording and only take a repaired object when the raw version could not be read.
      if (found.size && candidate === raw) break
    }
    return [...found.values()]
  }

  function isInsideComposer(el) {
    return !!el?.closest?.('#prompt-textarea, form:has(#prompt-textarea), [data-testid="composer"]')
  }

  function renderedText(el) {
    if (!el || el.closest?.(EXCLUDED_REPLY_SELECTOR) || isInsideComposer(el)) return ''
    if (el.getClientRects && !el.getClientRects().length) return ''
    if (typeof getComputedStyle === 'function') {
      const style = getComputedStyle(el)
      if (style.display === 'none' || style.visibility !== 'visible') return ''
    }
    return String(el.innerText || el.textContent || '').trim()
  }

  function visibleReplyText(root, currentUser, nextUser) {
    if (!root || !document.createTreeWalker) return ''
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const text = []
    let previousBlock
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const el = node.parentElement
      if (!el || !node.nodeValue || el.closest(EXCLUDED_REPLY_SELECTOR) || isInsideComposer(el)) continue
      if (el.closest('script, style, textarea, button, [data-message-author-role="user"], [data-turn="user"], [data-role="user"], [data-author="user"], [data-testid="user-message"]')) continue
      if (currentUser && (currentUser.contains(el) || !(currentUser.compareDocumentPosition(el) & 4))) continue
      if (nextUser && !(node.compareDocumentPosition(nextUser) & 4)) continue
      const style = getComputedStyle(el)
      if (style.display === 'none' || style.visibility !== 'visible' || !el.getClientRects().length) continue
      const block = el.closest('p, div, pre, li, td, article, section') || el
      if (previousBlock && previousBlock !== block) text.push('\n')
      text.push(node.nodeValue)
      previousBlock = block
    }
    return text.join('').slice(-MAX_REPLY_TEXT)
  }

  function roleFromLabel(value) {
    const label = String(value || '').trim().replace(/[:：]\s*$/, '').toLowerCase()
    if (/^(?:assistant|chatgpt(?: said)?|助手(?:说)?|chatgpt\s*说)$/.test(label)) return 'assistant'
    if (/^(?:user|you(?: said)?|用户|你(?:说)?|您(?:说)?)$/.test(label)) return 'user'
    return ''
  }

  function inferTurnRole(node) {
    const direct = ['data-message-author-role', 'data-turn', 'data-role', 'data-author', 'aria-label']
      .map(attr => roleFromLabel(node.getAttribute(attr))).find(Boolean)
    if (direct) return direct
    const testId = node.getAttribute('data-testid')
    if (testId === 'user-message' || testId === 'assistant-message') return testId.split('-')[0]
    if (node.matches('[class*="agent-turn"]')) return 'assistant'
    const heading = node.querySelector(':scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6, :scope > [role="heading"], :scope > .sr-only')
    const labelledBy = node.getAttribute('aria-labelledby')?.split(/\s+/)
      .map(id => document.getElementById(id)?.textContent).join(' ')
    return roleFromLabel(labelledBy || heading?.textContent)
  }

  function conversationTurnNodes(main) {
    const turns = []
    for (const node of main.querySelectorAll(TURN_SELECTOR)) {
      if (node.closest(EXCLUDED_REPLY_SELECTOR) || isInsideComposer(node)) continue
      const role = inferTurnRole(node)
      if (!role) continue
      // Some layouts put the same turn role on its article and message body.
      if (turns.some(turn => turn.role === role && turn.node.contains(node))) continue
      const text = renderedText(node)
      if (text) turns.push({ node, role, text })
    }
    return turns
  }

  function matchingPrompt(text, task) {
    const id = String(task?.batchId || '')
    if (!id || !text.includes(id)) return false
    const prompt = String(task.prompt || '').trim().replace(/\s+/g, ' ')
    const head = prompt.slice(0, 72)
    const observed = text.replace(/\s+/g, ' ')
    if (head.length >= 24 && observed.includes(head)) return true
    return /本批(?:批次号| ID 清单)|回复格式|候选 ID 清单|输出格式/.test(text) &&
      /选品矩阵|选品审核/.test(text)
  }

  function hasObservedUserPrompt(task) {
    const main = document.querySelector('main, [role="main"]') || document.body
    if (!main || !task?.batchId) return false
    return conversationTurnNodes(main).some(turn => turn.role === 'user' && turn.text.includes(task.batchId)) ||
      [...main.querySelectorAll(FORMATTED_REPLY_SELECTOR)].some(node => matchingPrompt(renderedText(node), task))
  }

  function inspectSelectionReply(task, options = {}) {
    const expected = String(task?.batchId || '')
    const main = document.querySelector('main, [role="main"]')
    const root = main?.textContent?.includes(expected) ? main : document.body || main
    const turns = root ? conversationTurnNodes(root) : []
    const currentUser = [...turns].reverse().find(turn =>
      turn.role === 'user' && (!task?.batchId || turn.text.includes(task.batchId)))
    const later = currentUser ? turns.slice(turns.indexOf(currentUser) + 1) : turns
    const firstLaterUser = currentUser ? later.findIndex(turn => turn.role === 'user') : -1
    const scoped = firstLaterUser >= 0 ? later.slice(0, firstLaterUser) : later
    const assistant = scoped.filter(turn => turn.role === 'assistant')
    const direct = new Map()
    const fallback = new Map()
    const partialText = []
    let userTurn = !!currentUser

    function readCandidates(node, text, candidates) {
      if (!text) return
      if (matchingPrompt(text, task)) {
        userTurn = true
        return
      }
      partialText.push(text)
      const texts = new Set([text])
      for (const code of node.querySelectorAll('pre, code, [role="code"]')) {
        const codeText = renderedText(code)
        if (codeText) texts.add(codeText)
      }
      for (const block of texts) {
        for (const object of extractAllJsonCandidates(block)) {
          if (looksLikeRealItemsJson(object)) candidates.set(jsonFingerprint(object), object)
        }
      }
    }

    for (const turn of assistant) readCandidates(turn.node, turn.text, direct)
    if (root) {
      for (const node of root.querySelectorAll(FORMATTED_REPLY_SELECTOR)) {
        if (turns.some(turn => turn.node.contains(node))) continue
        if (currentUser && !(currentUser.node.compareDocumentPosition(node) & 4)) continue
        if (firstLaterUser >= 0 && !(node.compareDocumentPosition(later[firstLaterUser].node) & 4)) continue
        readCandidates(node, renderedText(node), fallback)
      }
    }

    function ranked(candidates) {
      return [...candidates.entries()]
        .filter(([fingerprint, obj]) =>
          (!expected || obj.batchId === expected) && !options.excludeFpSet?.has(fingerprint))
        .reverse()
        .sort((a, b) => Number(jsonReadyForApply(b[1], task)) - Number(jsonReadyForApply(a[1], task)) ||
          b[1].items.length - a[1].items.length)
    }

    const asstMatches = ranked(direct)
    const fallbackMatches = ranked(fallback)
    const completeAssistant = asstMatches.find(([, obj]) => jsonReadyForApply(obj, task))
    const completeFallback = fallbackMatches.find(([, obj]) => jsonReadyForApply(obj, task))
    let plainMatches = []
    if (!completeAssistant && !completeFallback) {
      for (const scope of new Set([root, document.body])) {
        if (!scope || (expected && !scope.textContent?.includes(expected))) continue
        const plain = visibleReplyText(scope, currentUser?.node, firstLaterUser >= 0 ? later[firstLaterUser].node : null)
        if (!plain || (expected && !plain.includes(expected))) continue
        partialText.push(plain)
        const candidates = extractAllJsonCandidates(plain)
        plainMatches = ranked(new Map([...plainMatches, ...candidates.map(obj => [jsonFingerprint(obj), obj])]))
        if (plainMatches.some(([, obj]) => jsonReadyForApply(obj, task))) break
      }
    }
    const completePlain = plainMatches.find(([, obj]) => jsonReadyForApply(obj, task))
    const best = completeAssistant || completeFallback || completePlain || asstMatches[0] || fallbackMatches[0] || plainMatches[0]
    const parsed = best?.[1] || null
    const asstText = assistant.map(turn => turn.text).join('\n')
    const scrapeText = partialText.join('\n')
    const visibleBatchReply = !!expected && partialText.some(text =>
      text.includes(expected) && /["“](?:batchId|items)["”]/.test(text))
    return {
      userTurn,
      assistantTurn: assistant.length > 0 || !!parsed || visibleBatchReply,
      generating: isAssistantStillGenerating(),
      parsed,
      source: best ? (direct.has(best[0]) ? 'assistant' : fallback.has(best[0]) ? 'code-block' : 'visible-text') : 'none',
      n: parsed?.items?.length || 0,
      signature: best?.[0] || (assistant.at(-1)?.text || partialText.at(-1) || '').slice(-1000),
      asstLen: asstText.length,
      scrapeLen: scrapeText.length,
      candCount: new Set([...direct.keys(), ...fallback.keys()]).size,
      batchId: parsed?.batchId || '',
      roleCounts: {
        assistant: turns.filter(turn => turn.role === 'assistant').length,
        user: turns.filter(turn => turn.role === 'user').length
      }
    }
  }

  function diagnoseReply(task = activeTask, observation = inspectSelectionReply(task)) {
    return [
      'asst=' + observation.roleCounts.assistant,
      'user=' + observation.roleCounts.user,
      'asstLen=' + observation.asstLen,
      'scrapeLen=' + observation.scrapeLen,
      'reply=' + (observation.assistantTurn ? 'Y' : 'N'),
      'parsed=' + observation.n,
      'source=' + observation.source,
      'gen=' + (observation.generating ? 'Y' : 'N'),
      'composer=' + (findComposer() ? 'Y' : 'N'),
      'block=' + (detectBlockers() || '-'),
      'path=' + (location.pathname || '-')
    ].join(' ')
  }

  function refreshStorageKey(task) {
    const key = taskKey(task)
    return key ? REFRESHED_KEY_PREFIX + key : ''
  }

  function hasRefreshedForTask(task) {
    const key = refreshStorageKey(task)
    if (!key) return false
    try {
      return sessionStorage.getItem(key) === '1'
    } catch (_) {
      return false
    }
  }

  function markRefreshedForTask(task) {
    const key = refreshStorageKey(task)
    if (!key) return
    try {
      sessionStorage.setItem(key, '1')
    } catch (_) {
      /* ignore */
    }
  }

  function clearRefreshedForTask(task) {
    const key = refreshStorageKey(task)
    if (!key) return
    try {
      sessionStorage.removeItem(key)
    } catch (_) {
      /* ignore */
    }
  }

  function notifyWaitTimeout(batchId, reason, sawGenerating, parsedCount, createdAt, extras = {}) {
    try {
      chrome.runtime.sendMessage(
        {
          type: 'RGT_SELECTION_WAIT_TIMEOUT',
          batchId: batchId || '',
          createdAt,
          reason: reason || 'wait_reply_timeout',
          code: extras.code || '',
          refreshed: !!extras.refreshed,
          sawGenerating: !!sawGenerating,
          parsedCount: parsedCount != null ? Number(parsedCount) : 0
        },
        () => {
          void chrome.runtime.lastError
        }
      )
    } catch (_) {
      /* ignore */
    }
  }

  function expectedItemCount(task) {
    const n = task && task.expectedCount != null ? Number(task.expectedCount) : 0
    return n > 0 ? n : 0
  }

  function normalizeReplyItem(item) {
    if (!item || typeof item !== 'object') return null
    const id = typeof item.id === 'string' && /^(?:RG-)?\d+$/i.test(item.id.trim())
      ? Number(item.id.trim().replace(/^RG-/i, '')) : item.id
    const grade = typeof item.grade === 'string' ? item.grade.trim().toUpperCase() : ''
    return { id, grade, note: item.note ?? null }
  }

  const VALID_GRADES = new Set([
    'QUALIFIED', 'CONDITIONAL', 'DISQUALIFIED', 'PASS', 'APPROVED', 'OK', 'REVIEW', 'PARTIAL', 'FAIL', 'REJECTED',
    '完全正确', '达标入选', '产品符合', '审核通过', '适用于', '适用', '条件适用', '待人工审核', '待人工复核',
    '不正确', '淘汰', '筛除淘汰', '不符合', '审核未通过'
  ])

  function jsonReadyForApply(parsed, task) {
    return replyValidationIssue(parsed, task) === ''
  }

  function replyValidationIssue(parsed, task) {
    if (!looksLikeRealItemsJson(parsed)) return '尚未识别到评级结果'
    if (task?.batchId && parsed.batchId !== task.batchId) return '回复批次号与当前矩阵不一致'
    const need = expectedItemCount(task)
    const entries = parsed.items.map(normalizeReplyItem)
    const ids = entries.map(item => item?.id)
    if (ids.some(id => !Number.isSafeInteger(id) || id <= 0)) return '回复包含无效商品 ID'
    const unique = new Set(ids)
    if (unique.size !== ids.length) return '回复包含重复商品 ID'
    if (task?.expectedIds?.length) {
      const expected = new Set(task.expectedIds.map(Number))
      const foreign = ids.filter(id => !expected.has(id))
      if (foreign.length) return '回复包含本组以外的 ID ' + foreign.slice(0, 5).join('、')
      const missing = [...expected].filter(id => !unique.has(id))
      if (missing.length) return '本组缺少 ID ' + missing.slice(0, 5).join('、') + (missing.length > 5 ? ' 等' : '')
    }
    if (need && entries.length !== need) return `回复有 ${entries.length} 条，本组需要 ${need} 条`
    const badGrade = entries.find(item => !VALID_GRADES.has(item.grade))
    if (badGrade) return `ID ${badGrade.id} 的评级无效`
    const badNote = entries.find(item => item.note !== null && (typeof item.note !== 'string' || item.note.length > 500))
    return badNote ? `ID ${badNote.id} 的备注格式无效或超过 500 字符` : ''
  }

  /** 同窗旧回复指纹：batchId + 条数 + items 内容 */
  function jsonFingerprint(parsed) {
    if (!parsed || !Array.isArray(parsed.items) || !parsed.items.length) return ''
    try {
      return `${parsed.batchId || ''}|${parsed.items.length}|${JSON.stringify(parsed.items)}`
    } catch (_) {
      return `${parsed.batchId || ''}|${parsed.items.length}|len-fail`
    }
  }

  function applyPayload(task, parsed) {
    return new Promise(resolve => {
      const payload = {
        batchId: parsed.batchId,
        items: parsed.items.map(normalizeReplyItem)
      }
      const timer = setTimeout(() => resolve({
        ok: false, retryable: true, error: '等待后端回写确认超时'
      }), 35000)
      function finish(result) {
        clearTimeout(timer)
        resolve(result)
      }
      try {
        chrome.runtime.sendMessage({ type: 'RGT_SELECTION_APPLY', createdAt: task.createdAt, payload }, response => {
        const err = chrome.runtime.lastError
          if (response?.ok && response.queued) {
            finish({ ok: true, queued: true })
          return
        }
          if (err || !response?.ok || !response.data) {
            finish({
          ok: false,
              retryable: !!err || !response || response.retryable === true,
              error: err?.message || response?.error || '当前批次已切换或回写未确认'
        })
          return
        }
          finish({
          ok: true,
            updated: response.data.updated,
            paused: !!response.paused,
            completed: !!response.completed
          })
        })
      } catch (error) {
        finish({ ok: false, retryable: true, error: formatErr(error) })
      }
    })
  }

  function observeReplyChanges() {
    let wake
    let timer
    let dirty = false
    const root = document.body || document.documentElement
    const observer = new MutationObserver(records => {
      if (records.every(({ target }) =>
        (target.nodeType === 1 ? target : target.parentElement)?.closest('#' + PANEL_ID))) return
      dirty = true
      wake?.()
    })
    observer.observe(root, {
      subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['aria-busy', 'aria-label', 'data-is-streaming', 'data-message-author-role', 'data-testid', 'data-turn']
    })
    return {
      async next(interval = 1500) {
        if (!dirty) {
          await new Promise(resolve => {
            wake = resolve
            timer = setTimeout(resolve, interval)
          })
          clearTimeout(timer)
          wake = null
        }
        dirty = false
        await sleep(350)
      },
      stop() {
        observer.disconnect()
        clearTimeout(timer)
        wake?.()
      }
    }
  }

  async function applyReplyWithRetries(task, parsed) {
    const count = parsed.items.length
    const retryDelays = [1000, 3000]
    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      const message = attempt ? `正在重试回写（${attempt}/${retryDelays.length}）` : `正在回写 ${count} 条评级`
      setStatus(message, true, '回写')
      reportProgress(task, 'applying', message, count)
      const result = await applyPayload(task, parsed)
      if (result.queued) {
        setStatus('本组结果已交给 RGT 后台，正在等待保存确认…', true, '回写')
        return
      }
      if (result.ok) {
        recordSubmission(task, 'applied')
        clearRefreshedForTask(task)
        if (result.paused) setSelectionPausedLocal(true)
        applySuccessStatus(result.updated, count, result.completed)
        return
      }
      if (!result.retryable || attempt === retryDelays.length) {
        reportSelectionFailure(task, result.error || '评级回写失败，可重新检查本组回复', true, count)
          return
        }
      await sleep(retryDelays[attempt])
    }
  }

  async function waitReplyAndApply(task) {
    const startedAt = Date.now()
    const deadline = startedAt + MAX_WAIT_MS
    const changes = observeReplyChanges()
    const need = expectedItemCount(task)
    let confirmed = resolveSubmission(task, readSubmission(task))?.state === 'submitted'
    let lastEvidenceAt = startedAt
    let lastSignal = ''
    let lastFingerprint = ''
    let stableSince = 0
    let sawGenerating = false
    let stuckSince = 0
    let observation
    const alreadyRefreshed = hasRefreshedForTask(task)
    try {
      while (Date.now() < deadline) {
        if (retryUnsentRequested && taskKey(activeTask) === taskKey(task)) {
          retryUnsentRequested = false
          await retryUnsentGroup(task, true)
          continue
        }
        const blocker = detectBlockers()
        if (blocker) {
          reportSelectionFailure(task, blocker, true, observation?.n)
          return
        }

        const now = Date.now()
        observation = inspectSelectionReply(task)
        const { userTurn, assistantTurn, generating, parsed, n, signature } = observation
        if (!confirmed && (userTurn || parsed)) {
          confirmed = true
          recordSubmission(task, 'submitted')
          reportSubmitted(task, false)
        }
        sawGenerating ||= generating
        const signal = JSON.stringify([confirmed, assistantTurn, generating, signature, jsonFingerprint(parsed)])
        if (signal !== lastSignal) {
          lastEvidenceAt = now
          lastSignal = signal
        }

        const ready = !generating && jsonReadyForApply(parsed, task)
        const fingerprint = ready ? jsonFingerprint(parsed) : ''
        if (fingerprint !== lastFingerprint) {
          stableSince = now
          lastFingerprint = fingerprint
        }
        if (ready && now - stableSince >= 350) {
          await applyReplyWithRetries(task, parsed)
      return
    }

        // 已确认发送后，无论还在生成、迟迟无回复还是解析不到，卡住满阈值就刷新一次
        if (confirmed && !ready) {
          if (!stuckSince) stuckSince = now
    } else {
          stuckSince = 0
        }
        if (confirmed && !ready && !alreadyRefreshed && stuckSince &&
            now - stuckSince >= STUCK_REFRESH_MS) {
          markRefreshedForTask(task)
          const refreshMsg = '等待过久，正在刷新页面后继续检测'
          setStatus(refreshMsg, true, '等回复')
          reportProgress(task, 'recovering', refreshMsg, n)
          pushLog('warn', '等回复', refreshMsg)
          changes.stop()
          location.reload()
          return
        }

        let phase = 'waiting'
        let message = confirmed ? '等待 ChatGPT 回复' : '正在确认 ChatGPT 是否收到本组'
        if (generating) {
          phase = 'generating'
          message = 'ChatGPT 正在分析矩阵'
        } else if (ready) {
          message = `已识别 ${n} 条评级，正在确认回复完整`
        } else if (assistantTurn || parsed) {
          phase = 'partial'
          message = n ? `已识别 ${n}/${need} 条 · ${replyValidationIssue(parsed, task)}` : '已看到 ChatGPT 回复，正在识别评级'
        }
        setStatus(message, true, '等回复')
        reportProgress(task, phase, message, n)

        const idle = now - lastEvidenceAt
        if (!generating && idle >= (confirmed || sawGenerating ? REPLY_IDLE_MS : START_IDLE_MS)) break
        await changes.next(ready ? 50 : 1500)
      }
    } finally {
      changes.stop()
    }

    const parsedCount = observation?.n || 0
    const unparsedReply = !observation?.generating && !parsedCount && !!observation?.assistantTurn
    let timeoutCode = 'wait_reply_timeout'
    if (observation?.generating) timeoutCode = 'still_generating'
    else if (unparsedReply) timeoutCode = 'unparsed_reply'
    else if (!confirmed) timeoutCode = ''
    const message = observation?.generating
      ? 'ChatGPT 仍在分析，本组等待时间已达上限。继续后会查看原会话。'
      : parsedCount
      ? `已识别 ${parsedCount}/${need} 条 · ${replyValidationIssue(observation.parsed, task)}。可核对原会话后回写。`
      : unparsedReply
        ? 'ChatGPT 已回复，但尚未识别到本组评级。请核对原会话里的回复。'
        : confirmed
          ? '等待本组回复已超时。可打开原会话检查，继续后仍会读取本组。'
          : '尚未确认本组发送成功。请检查原会话，再继续回复检测。'
    setStatus(message, false, '等回复')
    notifyWaitTimeout(task.batchId, message, sawGenerating, parsedCount, task.createdAt, {
      code: timeoutCode,
      refreshed: hasRefreshedForTask(task)
    })
  }

  function scheduleSelection(request) {
    if (fillScheduled || running) return
    fillScheduled = true
    setTimeout(() => runSelection(request), 300)
  }

  function replyPing(message, sendResponse) {
    const blocker = detectBlockers()
    const composer = findComposer()
    const generating = isAssistantStillGenerating()
      sendResponse({
        ok: true,
      composerReady: !blocker && !!composer && !generating,
        hasComposer: !!composer,
        blocked: !!blocker,
        blocker: blocker || '',
        generating,
      running,
      submissionState: readSubmission(message.batchId ? message : activeTask)?.state || ''
      })
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'RGT_SELECTION_PING') {
      replyPing(message, sendResponse)
    } else if (message?.type === 'RGT_SELECTION_FILL') {
      scheduleSelection(message)
        sendResponse({ ok: true })
    }
    return false
  })

  async function boot() {
    const task = await getTask(2, true)
    if (!task?.runId) return
    activeTask = task
    ensurePanel()
    if (task.observeOnly) {
      if (inspectSelectionReply(task).parsed) scheduleSelection({ ...task, observeOnly: true })
    } else if (resolveSubmission(task, readSubmission(task)) || hasSubmittedPrompt(task)) {
      scheduleSelection(task)
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true })
  } else {
    boot()
  }
})()
