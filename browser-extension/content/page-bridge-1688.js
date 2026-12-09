/**
 * Runs in page MAIN world (via script src). Copies window.context / __INIT_DATA
 * onto <html data-rgt-init> so the isolated content script can read it.
 * Must be a separate file — inline script.textContent is blocked by CSP.
 */
(function () {
  try {
    var keys = [
      'context',
      '__INIT_DATA',
      '__INIT_DATA_V2',
      'contextData',
      '__GLOBAL_DATA',
      'iDetailData',
      'offerDetailData'
    ]
    var hit = null
    for (var i = 0; i < keys.length; i++) {
      if (window[keys[i]]) {
        hit = window[keys[i]]
        break
      }
    }
    if (hit) {
      var json = JSON.stringify(hit)
      if (json.length > 2000000) json = json.slice(0, 2000000)
      document.documentElement.setAttribute('data-rgt-init', json)
      document.documentElement.setAttribute('data-rgt-init-ok', '1')
    }
  } catch (e) {
    /* ignore */
  }
  try {
    window.postMessage({ type: 'RGT_1688_INIT_DONE' }, '*')
  } catch (e2) {
    /* ignore */
  }
})()
