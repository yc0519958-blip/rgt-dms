/**
 * 1688 H5 MTOP helpers (runs in extension content-script world with page cookies via fetch credentials).
 * Upload API: mtop.1688.imageService.putImage
 */
(function () {
  const APP_KEY = '12574478'
  const JSV = '2.7.2'
  const API_V = '1.0'
  const UPLOAD_API = 'mtop.1688.imageService.putImage'
  const TOKEN_API = 'mtop.ovs.traffic.landing.seotaglist.queryHotSearchWord'
  const UPLOAD_APP_NAME = 'searchImageUpload'
  const UPLOAD_APP_KEY = 'pvvljh1grxcmaay2vgpe9nb68gg9ueg2'
  const HOST = 'https://h5api.m.1688.com'

  function getCookie(name) {
    const m = document.cookie.match(new RegExp('(?:^|; )' + name.replace(/([.$?*|{}()[\]\\/+^])/g, '\\$1') + '=([^;]*)'))
    return m ? decodeURIComponent(m[1]) : ''
  }

  function md5(str) {
    // Minimal MD5 (public domain style) for MTOP sign
    function cmn(q, a, b, x, s, t) {
      a = add(add(a, q), add(x, t))
      return add((a << s) | (a >>> (32 - s)), b)
    }
    function ff(a, b, c, d, x, s, t) {
      return cmn((b & c) | (~b & d), a, b, x, s, t)
    }
    function gg(a, b, c, d, x, s, t) {
      return cmn((b & d) | (c & ~d), a, b, x, s, t)
    }
    function hh(a, b, c, d, x, s, t) {
      return cmn(b ^ c ^ d, a, b, x, s, t)
    }
    function ii(a, b, c, d, x, s, t) {
      return cmn(c ^ (b | ~d), a, b, x, s, t)
    }
    function add(x, y) {
      const lsw = (x & 0xffff) + (y & 0xffff)
      const msw = (x >> 16) + (y >> 16) + (lsw >> 16)
      return (msw << 16) | (lsw & 0xffff)
    }
    function rhex(n) {
      let s = ''
      for (let j = 0; j < 4; j++) s += ('0' + ((n >> (j * 8)) & 0xff).toString(16)).slice(-2)
      return s
    }
    function str2bin(s) {
      const nblk = ((s.length + 8) >> 6) + 1
      const blks = new Array(nblk * 16).fill(0)
      for (let i = 0; i < s.length; i++) blks[i >> 2] |= s.charCodeAt(i) << ((i % 4) * 8)
      blks[s.length >> 2] |= 0x80 << ((s.length % 4) * 8)
      blks[nblk * 16 - 2] = s.length * 8
      return blks
    }

    const x = str2bin(unescape(encodeURIComponent(str)))
    let a = 1732584193
    let b = -271733879
    let c = -1732584194
    let d = 271733878
    for (let i = 0; i < x.length; i += 16) {
      const oa = a
      const ob = b
      const oc = c
      const od = d
      a = ff(a, b, c, d, x[i], 7, -680876936)
      d = ff(d, a, b, c, x[i + 1], 12, -389564586)
      c = ff(c, d, a, b, x[i + 2], 17, 606105819)
      b = ff(b, c, d, a, x[i + 3], 22, -1044525330)
      a = ff(a, b, c, d, x[i + 4], 7, -176418897)
      d = ff(d, a, b, c, x[i + 5], 12, 1200080426)
      c = ff(c, d, a, b, x[i + 6], 17, -1473231341)
      b = ff(b, c, d, a, x[i + 7], 22, -45705983)
      a = ff(a, b, c, d, x[i + 8], 7, 1770035416)
      d = ff(d, a, b, c, x[i + 9], 12, -1958414417)
      c = ff(c, d, a, b, x[i + 10], 17, -42063)
      b = ff(b, c, d, a, x[i + 11], 22, -1990404162)
      a = ff(a, b, c, d, x[i + 12], 7, 1804603682)
      d = ff(d, a, b, c, x[i + 13], 12, -40341101)
      c = ff(c, d, a, b, x[i + 14], 17, -1502002290)
      b = ff(b, c, d, a, x[i + 15], 22, 1236535329)
      a = gg(a, b, c, d, x[i + 1], 5, -165796510)
      d = gg(d, a, b, c, x[i + 6], 9, -1069501632)
      c = gg(c, d, a, b, x[i + 11], 14, 643717713)
      b = gg(b, c, d, a, x[i], 20, -373897302)
      a = gg(a, b, c, d, x[i + 5], 5, -701558691)
      d = gg(d, a, b, c, x[i + 10], 9, 38016083)
      c = gg(c, d, a, b, x[i + 15], 14, -660478335)
      b = gg(b, c, d, a, x[i + 4], 20, -405537848)
      a = gg(a, b, c, d, x[i + 9], 5, 568446438)
      d = gg(d, a, b, c, x[i + 14], 9, -1019803690)
      c = gg(c, d, a, b, x[i + 3], 14, -187363961)
      b = gg(b, c, d, a, x[i + 8], 20, 1163531501)
      a = gg(a, b, c, d, x[i + 13], 5, -1444681467)
      d = gg(d, a, b, c, x[i + 2], 9, -51403784)
      c = gg(c, d, a, b, x[i + 7], 14, 1735328473)
      b = gg(b, c, d, a, x[i + 12], 20, -1926607734)
      a = hh(a, b, c, d, x[i + 5], 4, -378558)
      d = hh(d, a, b, c, x[i + 8], 11, -2022574463)
      c = hh(c, d, a, b, x[i + 11], 16, 1839030562)
      b = hh(b, c, d, a, x[i + 14], 23, -35309556)
      a = hh(a, b, c, d, x[i + 1], 4, -1530992060)
      d = hh(d, a, b, c, x[i + 4], 11, 1272893353)
      c = hh(c, d, a, b, x[i + 7], 16, -155497632)
      b = hh(b, c, d, a, x[i + 10], 23, -1094730640)
      a = hh(a, b, c, d, x[i + 13], 4, 681279174)
      d = hh(d, a, b, c, x[i], 11, -358537222)
      c = hh(c, d, a, b, x[i + 3], 16, -722521979)
      b = hh(b, c, d, a, x[i + 6], 23, 76029189)
      a = hh(a, b, c, d, x[i + 9], 4, -640364487)
      d = hh(d, a, b, c, x[i + 12], 11, -421815835)
      c = hh(c, d, a, b, x[i + 15], 16, 530742520)
      b = hh(b, c, d, a, x[i + 2], 23, -995338651)
      a = ii(a, b, c, d, x[i], 6, -198630844)
      d = ii(d, a, b, c, x[i + 7], 10, 1126891415)
      c = ii(c, d, a, b, x[i + 14], 15, -1416354905)
      b = ii(b, c, d, a, x[i + 5], 21, -57434055)
      a = ii(a, b, c, d, x[i + 12], 6, 1700485571)
      d = ii(d, a, b, c, x[i + 3], 10, -1894986606)
      c = ii(c, d, a, b, x[i + 10], 15, -1051523)
      b = ii(b, c, d, a, x[i + 1], 21, -2054922799)
      a = ii(a, b, c, d, x[i + 8], 6, 1873313359)
      d = ii(d, a, b, c, x[i + 15], 10, -30611744)
      c = ii(c, d, a, b, x[i + 6], 15, -1560198380)
      b = ii(b, c, d, a, x[i + 13], 21, 1309151649)
      a = ii(a, b, c, d, x[i + 4], 6, -145523070)
      d = ii(d, a, b, c, x[i + 11], 10, -1120210379)
      c = ii(c, d, a, b, x[i + 2], 15, 718787259)
      b = ii(b, c, d, a, x[i + 9], 21, -343485551)
      a = add(a, oa)
      b = add(b, ob)
      c = add(c, oc)
      d = add(d, od)
    }
    return rhex(a) + rhex(b) + rhex(c) + rhex(d)
  }

  function getTokenFromCookie() {
    const raw = getCookie('_m_h5_tk')
    if (!raw) return ''
    return String(raw).split('_')[0] || ''
  }

  async function bootstrapToken() {
    // Hitting any h5 api with dummy sign sets _m_h5_tk via Set-Cookie
    const t = Date.now()
    const data = '{}'
    const url =
      `${HOST}/h5/${TOKEN_API.toLowerCase()}/${API_V}/` +
      `?jsv=${encodeURIComponent(JSV)}` +
      `&appKey=${APP_KEY}` +
      `&t=${t}` +
      `&sign=x` +
      `&api=${encodeURIComponent(TOKEN_API)}` +
      `&v=${API_V}` +
      `&type=json` +
      `&dataType=jsonp` +
      `&data=${encodeURIComponent(data)}`
    await fetch(url, {
      method: 'GET',
      credentials: 'include',
      headers: { Referer: 'https://www.1688.com/' }
    }).catch(() => {})
  }

  async function ensureToken() {
    let token = getTokenFromCookie()
    if (!token) {
      await bootstrapToken()
      token = getTokenFromCookie()
    }
    if (!token) throw new Error('未获取到 1688 Token，请先在 Chrome 打开并登录 1688')
    return token
  }

  function stripDataUrl(base64OrDataUrl) {
    const s = String(base64OrDataUrl || '')
    const m = s.match(/^data:[^;]+;base64,(.+)$/i)
    return m ? m[1] : s
  }

  function extractImageId(body) {
    if (!body) return ''
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body)
      } catch (_) {
        return ''
      }
    }
    const data = body.data || body
    const candidates = [
      data && data.imageId,
      data && data.imageID,
      data && data.result && data.result.imageId,
      data && data.model && data.model.imageId,
      body.imageId
    ]
    for (const c of candidates) {
      if (c != null && String(c).trim()) return String(c).trim()
    }
    // deep scan
    try {
      const json = JSON.stringify(body)
      const m = json.match(/"imageId"\s*:\s*"?(\d+)"?/)
      if (m) return m[1]
    } catch (_) { /* ignore */ }
    return ''
  }

  async function uploadImageBase64(base64OrDataUrl) {
    const imageBase64 = stripDataUrl(base64OrDataUrl)
    if (!imageBase64) throw new Error('图片数据为空')

    let token = await ensureToken()
    const dataObj = {
      imageBase64,
      appName: UPLOAD_APP_NAME,
      appKey: UPLOAD_APP_KEY
    }
    const data = JSON.stringify(dataObj)

    async function once(tok) {
      const t = Date.now()
      const sign = md5(`${tok}&${t}&${APP_KEY}&${data}`)
      const url =
        `${HOST}/h5/${UPLOAD_API.toLowerCase()}/${API_V}/` +
        `?jsv=${encodeURIComponent(JSV)}` +
        `&appKey=${APP_KEY}` +
        `&t=${t}` +
        `&api=${encodeURIComponent(UPLOAD_API)}` +
        `&ecode=0` +
        `&v=${API_V}` +
        `&type=originaljson` +
        `&dataType=jsonp` +
        `&sign=${sign}`
      const resp = await fetch(url, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Referer: 'https://www.1688.com/'
        },
        body: `data=${encodeURIComponent(data)}`
      })
      const text = await resp.text()
      let json
      try {
        json = JSON.parse(text)
      } catch (_) {
        throw new Error('图搜上传返回非 JSON')
      }
      return json
    }

    let json = await once(token)
    const ret = Array.isArray(json.ret) ? json.ret.join(' ') : String(json.ret || json.message || '')
    if (/TOKEN|SESSION|ILLEGAL|登录|未登录|FAIL_SYS/i.test(ret) && !extractImageId(json)) {
      await bootstrapToken()
      token = await ensureToken()
      json = await once(token)
    }

    const imageId = extractImageId(json)
    if (!imageId) {
      const ret2 = Array.isArray(json.ret) ? json.ret.join(';') : JSON.stringify(json.ret || json)
      if (/punish|验证|登录|login|FAIL_SYS_USER/i.test(ret2)) {
        throw new Error('1688 需要登录或验证，请先在 Chrome 登录 1688 后再试')
      }
      throw new Error(`图搜上传未返回 imageId：${ret2.slice(0, 180)}`)
    }
    return { imageId, raw: json }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.type !== 'RGT_1688_MTOP_UPLOAD') return false
    uploadImageBase64(message.dataUrl || message.imageBase64)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }))
    return true
  })
})()
