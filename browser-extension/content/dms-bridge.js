(function () {
  const EXT_ID = chrome.runtime.id

  function publishExtId() {
    // Content-script DOM + same-origin localStorage are visible to the page.
    // Do NOT inject inline <script> — Vite/CSP blocks it (unsafe-inline).
    try {
      document.documentElement.dataset.rgtExtId = EXT_ID
      document.documentElement.dataset.rgtBridge = '1'
    } catch (_) { /* ignore */ }
    try {
      localStorage.setItem('rgt_ext_id', EXT_ID)
    } catch (_) { /* ignore */ }
    try {
      window.postMessage(
        { source: 'RGT_EXT', type: 'RGT_EXT_READY', extId: EXT_ID },
        '*'
      )
    } catch (_) { /* ignore */ }
  }

  publishExtId()
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', publishExtId, { once: true })
  }

  function ackToPage(type, requestId, payload) {
    window.postMessage(
      Object.assign(
        {
          source: 'RGT_EXT',
          type,
          requestId
        },
        payload
      ),
      '*'
    )
  }

  const autorunCommands = new Set([
    'RGT_AUTORUN_START',
    'RGT_AUTORUN_STATUS',
    'RGT_AUTORUN_PAUSE',
    'RGT_AUTORUN_RESUME',
    'RGT_AUTORUN_STOP',
    'RGT_AUTORUN_FOCUS',
    'RGT_AUTORUN_APPLY'
  ])
  const amazonBatchCommands = new Set([
    'RGT_AMAZON_BATCH_START',
    'RGT_AMAZON_BATCH_STATUS',
    'RGT_AMAZON_BATCH_PAUSE',
    'RGT_AMAZON_BATCH_RESUME',
    'RGT_AMAZON_BATCH_STOP'
  ])

  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== window.location.origin) return
    const data = event.data
    if (!data || data.source !== 'RGT_DMS') return

    if (autorunCommands.has(data.type)) {
      const { type, requestId, runId, ids, groups, keywordReview, rows, cols, token, batchId, items, conversationUrl } = data
      const ack = (payload) => ackToPage('RGT_AUTORUN_ACK', requestId, payload)
      try {
        chrome.runtime.sendMessage({ type, runId, ids, groups, keywordReview, rows, cols, token, batchId, items, conversationUrl }, (response) => {
          const error = chrome.runtime.lastError
          ack(error ? { ok: false, error: error.message } : response || { ok: false, error: '扩展未返回选品状态' })
        })
      } catch (error) {
        ack({ ok: false, error: error.message })
      }
      return
    }
    if (amazonBatchCommands.has(data.type)) {
      const { type, requestId, payload } = data
      try {
        chrome.runtime.sendMessage({ type, requestId, payload }, (response) => {
          const error = chrome.runtime.lastError
          ackToPage('RGT_AMAZON_BATCH_ACK', requestId, error
            ? { ok: false, transportError: true, error: error.message || '扩展请求失败' }
            : response || { ok: false, error: '扩展未返回批量采集状态' })
        })
      } catch (error) {
        ackToPage('RGT_AMAZON_BATCH_ACK', requestId, { ok: false, transportError: true, error: error.message || String(error) })
      }
      return
    }
    if (data.type === 'RGT_1688_IMAGE_SEARCH') {
      const requestId = data.requestId || ''
      const imageUrl = (data.imageUrl || '').trim()
      const jobId = data.jobId != null ? Number(data.jobId) : null
      const sourceAsin = (data.sourceAsin || '').trim().toUpperCase() || null
      const sourceRawId = data.sourceRawId != null ? Number(data.sourceRawId) : null

      function ack(payload) {
        ackToPage('RGT_1688_IMAGE_SEARCH_ACK', requestId, payload)
      }

      if (!imageUrl) {
        ack({ ok: false, error: '图片网址为空' })
        return
      }

      try {
        chrome.runtime.sendMessage(
          { type: 'RGT_1688_IMAGE_SEARCH', imageUrl, requestId, jobId, sourceAsin, sourceRawId },
          (resp) => {
            const err = chrome.runtime.lastError
            if (err) {
              ack({ ok: false, error: err.message || '插件未响应' })
              return
            }
            if (!resp || !resp.ok) {
              ack({ ok: false, error: (resp && resp.error) || '图搜启动失败' })
              return
            }
            ack({ ok: true, message: resp.message || '已打开 1688 图搜' })
          }
        )
      } catch (e) {
        ack({ ok: false, error: e.message || String(e) })
      }
      return
    }
  })

  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'RGT_AUTORUN_UPDATED') {
      ackToPage(message.type, '', { run: message.run })
    }
  })
})()
