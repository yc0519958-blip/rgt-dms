(function () {
  const BTN_ID = 'rgt-crawl-btn'
  const CHECK_ID = 'rgt-include-variants'
  const ENRICH_ID = 'rgt-enrich-dp'
  const WRAP_ID = 'rgt-crawl-wrap'
  const PANEL_ID = 'rgt-search-panel'
  const STORAGE_KEY = 'rgtIncludeVariants'
  const STORAGE_ENRICH = 'rgtSearchEnrichDp'
  const STORAGE_RULES = 'rgtDropshipRules'
  const STORAGE_JOB = 'rgtSearchJob'
  const STORAGE_BATCH_CONTEXT = 'rgtAmazonBatchContext'
  const MAX_VARIANTS = 20
  const MAX_ENRICH = 40
  const SEARCH_JOB_TTL_MS = 30 * 60 * 1000
  const SS_SCROLL_DWELL_MS = 600
  const SS_SEARCH_TAIL_MS = 15000
  const SS_DETAIL_LIMIT_MS = 15000
  const SS_QUIET_MS = 1500
  const SS_REQUIRED_FIELDS = [
    ['sales30dParent', 'sales30dParent'], ['sales30dChild', 'sales30dChild'],
    ['salesRevenue', 'salesRevenue'], ['fbaFee', 'fbaFee'], ['variantCount', 'variantCount'],
    ['ssPrice', 'ssPrice'], ['ssRating', 'ssRating'], ['launchDate', 'launchDate'],
    ['organicKeywordCount', 'organicKeyword'], ['adKeywordCount', 'adKeyword']
  ]

  /** Fixed delivery zip per marketplace host (aligned with DMS 平台采集站点). */
  const MARKETPLACE_ZIPS = {
    'www.amazon.com': { site: 'US', zip: '10001', pos: /united\s*states|\busa\b|\bny\b|\bca\b|\btx\b|\b10001\b/i, neg: /china|中国|\bcn\b|hong\s*kong|新加坡|japan|deutschland|germany|france|united\s*kingdom|\buk\b/i },
    'www.amazon.de': { site: 'DE', zip: '10115', pos: /deutschland|germany|\bde\b|\b10115\b/i, neg: /china|中国|united\s*states|\busa\b/i },
    'www.amazon.co.uk': { site: 'UK', zip: 'SW1A 1AA', pos: /united\s*kingdom|\buk\b|england|london|sw1a/i, neg: /china|中国|united\s*states|\busa\b|deutschland/i },
    'www.amazon.ca': { site: 'CA', zip: 'M5V 3L9', pos: /canada|\bca\b|m5v|toronto|ontario/i, neg: /china|中国|united\s*states(?!\s*of)?|\busa\b/i },
    'www.amazon.fr': { site: 'FR', zip: '75001', pos: /france|\bfr\b|paris|\b75001\b/i, neg: /china|中国|united\s*states|\busa\b|deutschland/i },
    'www.amazon.it': { site: 'IT', zip: '00118', pos: /italia|italy|\bit\b|roma|\b00118\b/i, neg: /china|中国|united\s*states|\busa\b/i },
    'www.amazon.es': { site: 'ES', zip: '28001', pos: /españa|spain|\bes\b|madrid|\b28001\b/i, neg: /china|中国|united\s*states|\busa\b/i },
    'www.amazon.co.jp': { site: 'JP', zip: '100-0001', pos: /日本|japan|\bjp\b|東京|tokyo|100-?0001/i, neg: /china|中国|united\s*states|\busa\b/i }
  }

  let zipEnsurePromise = null

  const LB_TO_KG = 0.45359237
  const OZ_TO_KG = 0.028349523125

  const DROPSHIP_DEFAULTS = {
    minPrice: 8,
    maxPrice: 45,
    minRating: 4.0,
    minReviews: 50,
    maxReviews: 8000,
    minMonthlySales: 30,
    maxSellerCount: 10
  }

  const HARD_BAN_RE = /\bgift\s*cards?\b|\bkindle\b|\be-?book\b|\bsubscription\b|\bfire\s*tv\b|\becho\s*dot\b|\balexa\b|\bvape\b|\btobacco\b|\bwine\b|\bbeer\b|\balcohol\b|\bedible\b|\bsnack\b|\bvitamin\b|\bsupplement\b|\bmedicine\b|\bmedical\b|\bcosmetic\b|\bmakeup\b|\bserum\b|\blotion\b|\bperfume\b|\badult\b|\bsex\s*toy\b|\blithium\b|\bbattery\b|\bbatteries\b|\brechargeable\s*battery\b|\biphone\b|\bipad\b|\bmacbook\b|\blaptop\b|\brefrigerator\b|\bwashing\s*machine\b/i
  const LIQUID_RE = /\b(liquid|oil|juice|syrup|sauce|cream|gel|spray|refill)\b/i
  const IP_BAN_RE = /\b(disney|nike|adidas|gucci|louis\s*vuitton|\blv\b|supreme|pokemon|marvel|hello\s*kitty|sanrio|\blego\b|star\s*wars|harry\s*potter)\b/i
  const AMAZON_BRAND_RE = /\bamazon\s*basics\b|\bamazon\s*essentials\b|\bamazon\s*brand\b|\bkindle\b|\becho\b|\bfire\s*tv\b|\balexa\b/i

  let scraping = false
  let includeVariants = false
  let requestedSearchPageRange = null
  /** null = unset (default wait); true/false from URL / batch / job */
  let requestedWaitSellerSprite = null
  let activeAmazonBatchTask = null
  let enrichDp = false
  let dropshipRules = Object.assign({}, DROPSHIP_DEFAULTS)

  function normalizeWaitSellerSprite(value) {
    if (value === false || value === 0 || value === '0' || value === 'false') return false
    if (value === true || value === 1 || value === '1' || value === 'true') return true
    return null
  }

  function shouldWaitSellerSprite(override) {
    const fromOverride = normalizeWaitSellerSprite(override)
    if (fromOverride != null) return fromOverride
    const fromRequested = normalizeWaitSellerSprite(requestedWaitSellerSprite)
    if (fromRequested != null) return fromRequested
    return true
  }

  function isProductPage() {
    const path = location.pathname || ''
    return /\/dp\/[A-Z0-9]{8,}/i.test(path) || /\/gp\/product\/[A-Z0-9]{8,}/i.test(path)
  }

  function amazonSearchIntent(urlOrHref) {
    try {
      const u = typeof urlOrHref === 'string' ? new URL(urlOrHref, location.origin) : new URL(String(urlOrHref || location.href))
      const host = (u.hostname || '').replace(/^www\./i, '').toLowerCase()
      const path = (u.pathname || '').replace(/\/+$/, '') || '/'
      const k = (u.searchParams.get('k') || '').trim().toLowerCase()
      const pageRaw = u.searchParams.get('page')
      const page = pageRaw && /^\d+$/.test(pageRaw) ? Math.max(1, parseInt(pageRaw, 10)) : 1
      return { host, path, k, page }
    } catch (_) {
      return null
    }
  }

  /** Same search intent if host + keyword + page match; ignore qid/ref/xpid noise. */
  function sameAmazonSearchIntent(aHref, bHref) {
    const a = amazonSearchIntent(aHref)
    const b = amazonSearchIntent(bHref)
    if (!a || !b) return false
    if (a.host !== b.host) return false
    const aSearch = /^\/s(\/|$)/i.test(a.path)
    const bSearch = /^\/s(\/|$)/i.test(b.path)
    if (aSearch !== bSearch) return false
    if (a.k || b.k) {
      if (a.k !== b.k) return false
    }
    return a.page === b.page
  }

  function isSearchPage() {
    if (isProductPage()) return false
    const path = location.pathname || ''
    const search = location.search || ''
    if (/^\/s\/?$/i.test(path) || /^\/s\//i.test(path)) return true
    if (/[?&]rh=n(%3A|:)/i.test(search)) return true
    if (qs('div[data-component-type="s-search-result"][data-asin]')) return true
    if (qs('#search div.s-main-slot')) return true
    return false
  }

  function textOf(el) {
    return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : ''
  }

  function qs(sel, root) {
    return (root || document).querySelector(sel)
  }

  function qsa(sel, root) {
    return Array.from((root || document).querySelectorAll(sel))
  }

  function extractAsin() {
    const input = qs('#ASIN') || qs('input[name="ASIN"]')
    if (input && input.value) return input.value.trim().toUpperCase()
    const fromTable = extractDetailValue('ASIN')
    if (fromTable) return fromTable.toUpperCase()
    const m = location.pathname.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{8,})/i)
    return m ? m[1].toUpperCase() : ''
  }

  function extractTitle() {
    return textOf(qs('#productTitle')) || textOf(qs('#title span')) || textOf(qs('#title')) || document.title
  }

  function extractPriceFromRoot(root) {
    const scope = root || document
    const symbol = textOf(qs('.a-price-symbol', scope))
    const whole = textOf(qs('.a-price-whole', scope)).replace(/[^\d]/g, '')
    const fraction = textOf(qs('.a-price-fraction', scope)).replace(/[^\d]/g, '')
    if (whole) {
      const raw = `${symbol || '$'}${whole}.${fraction || '00'}`
      return parsePrice(raw)
    }
    const a11y = textOf(qs('.apex-pricetopay-accessibility-label', scope))
      || textOf(qs('.a-price [aria-hidden="true"]', scope))
      || textOf(qs('.a-offscreen', scope))
    if (a11y) return parsePrice(a11y)
    return { price: null, currency: 'USD' }
  }

  function extractMainPrice() {
    const blocks = [
      '#corePriceDisplay_desktop_feature_div',
      '#corePrice_feature_div',
      '#apex_desktop',
      '#tp_price_block_total_price_ww'
    ]
    for (const sel of blocks) {
      const root = qs(sel)
      if (!root) continue
      const p = extractPriceFromRoot(root)
      if (p.price != null) return p
    }
    return extractPriceFromRoot(document)
  }

  function parsePrice(raw) {
    if (!raw) return { price: null, currency: 'USD' }
    const text = String(raw)
    const currency = /€|\bEUR\b/i.test(text) ? 'EUR'
      : /£|\bGBP\b/i.test(text) ? 'GBP'
        : /¥|￥|\bJPY\b/i.test(text) ? 'JPY'
          : /\bCAD\b|C\$/i.test(text) ? 'CAD'
            : /₹|\bINR\b/i.test(text) ? 'INR'
              : /\bAUD\b|A\$/i.test(text) ? 'AUD'
                : /\bMXN\b|MX\$/i.test(text) ? 'MXN'
                  : /\bPLN\b|zł/i.test(text) ? 'PLN'
                    : /\bSGD\b|S\$/i.test(text) ? 'SGD'
                      : /\bAED\b/i.test(text) ? 'AED'
                        : /\bSAR\b/i.test(text) ? 'SAR'
                          : /\bBRL\b|R\$/i.test(text) ? 'BRL'
                            : marketplaceCurrency()
    const price = parseSsMoney(text)
    return { price: Number.isFinite(price) ? price : null, currency }
  }

  function marketplaceCurrency(host) {
    const hostname = String(host || location.hostname || '').toLowerCase()
    if (/amazon\.co\.uk$/.test(hostname)) return 'GBP'
    if (/amazon\.(?:de|fr|it|es|nl|com\.be|se)$/.test(hostname)) return 'EUR'
    if (/amazon\.ca$/.test(hostname)) return 'CAD'
    if (/amazon\.co\.jp$/.test(hostname)) return 'JPY'
    if (/amazon\.com\.au$/.test(hostname)) return 'AUD'
    if (/amazon\.com\.mx$/.test(hostname)) return 'MXN'
    if (/amazon\.in$/.test(hostname)) return 'INR'
    if (/amazon\.sg$/.test(hostname)) return 'SGD'
    if (/amazon\.ae$/.test(hostname)) return 'AED'
    if (/amazon\.sa$/.test(hostname)) return 'SAR'
    if (/amazon\.pl$/.test(hostname)) return 'PLN'
    if (/amazon\.com\.br$/.test(hostname)) return 'BRL'
    return 'USD'
  }

  /** Strip Amazon CDN size tokens so ._SS40_ / ._AC_SL1500_ collapse to one key. */
  function imageCanonicalKey(url) {
    if (!url) return ''
    let u = String(url).trim()
    const q = u.indexOf('?')
    if (q >= 0) u = u.slice(0, q)
    const h = u.indexOf('#')
    if (h >= 0) u = u.slice(0, h)
    u = u.replace(/\._[A-Z0-9,_]+_\./gi, '.')
    return u.toLowerCase()
  }

  function imageQualityScore(url) {
    const u = (url || '').toUpperCase()
    let score = 0
    if (u.includes('_AC_SL1500_') || u.includes('SL1500')) score += 50
    if (u.includes('_AC_SL1000_') || u.includes('SL1000')) score += 40
    if (u.includes('_AC_SX') || u.includes('_AC_SY')) score += 20
    if (/_SS(40|50|60)_|_SX38_/.test(u)) score -= 30
    return score + Math.min(u.length / 50, 10)
  }

  function preferBetterImage(existing, candidate) {
    if (!existing) return candidate
    if (!candidate) return existing
    const a = imageQualityScore(existing)
    const b = imageQualityScore(candidate)
    if (b > a) return candidate
    if (b === a && candidate.length > existing.length) return candidate
    return existing
  }

  function extractImages() {
    const byKey = new Map()
    const push = (u) => {
      if (!u || typeof u !== 'string') return
      let url = u.trim()
      if (!url.startsWith('http')) return
      // Upgrade tiny thumbs toward a usable size when only SS token present
      url = url.replace(/\._SS\d+_\./i, '._AC_SL1500_.')
      const key = imageCanonicalKey(url)
      if (!key) return
      byKey.set(key, preferBetterImage(byKey.get(key), url))
    }

    const landing = qs('#landingImage') || qs('#imgTagWrapperId img')
    if (landing) {
      push(landing.getAttribute('data-old-hires'))
      push(landing.getAttribute('src'))
      const dyn = landing.getAttribute('data-a-dynamic-image')
      if (dyn && dyn.startsWith('{')) {
        try {
          Object.keys(JSON.parse(dyn)).forEach(push)
        } catch (_) { /* ignore */ }
      }
    }

    qsa('ul.desktop-media-mainView li.image:not([data-csa-c-media-type="VIDEO"]) img, ul.desktop-media-mainView li.image [data-old-hires]').forEach((node) => {
      if (node.tagName === 'IMG') {
        push(node.getAttribute('data-old-hires') || node.getAttribute('src'))
      } else {
        push(node.getAttribute('data-old-hires'))
      }
    })

    qsa('#altImages img').forEach((img) => {
      push(img.getAttribute('data-old-hires') || img.src)
    })

    return Array.from(byKey.values()).slice(0, 20)
  }

  function extractBullets() {
    const bullets = qsa('#feature-bullets li .a-list-item, #featurebullets_feature_div li .a-list-item, ul.a-unordered-list.a-vertical.a-spacing-mini li .a-list-item')
      .map(textOf)
      .filter((t) => t && t.length > 8 && !/see more|单击|点击/i.test(t))
    return [...new Set(bullets)].join('\n').slice(0, 8000)
  }

  function extractDetailValue(label) {
    const rows = qsa('#productDetails_detailBullets_sections1 tr, #productDetails_techSpec_section_1 tr, table.prodDetTable tr')
    for (const tr of rows) {
      const th = textOf(qs('th', tr))
      if (th && th.toLowerCase() === label.toLowerCase()) {
        return textOf(qs('td', tr))
      }
    }
    return ''
  }

  /** Convert recognized units to kg; unknown units kept as-is. */
  function toKg(weight, unit) {
    if (weight == null || !Number.isFinite(weight)) {
      return { weight: null, weightUnit: unit || 'kg' }
    }
    const u = (unit || '').trim().toLowerCase()
    let kg = null
    if (!u || u === 'kg' || u.startsWith('kilogram')) {
      kg = weight
    } else if (u === 'lb' || u === 'lbs' || u.startsWith('pound')) {
      kg = weight * LB_TO_KG
    } else if (u === 'oz' || u.startsWith('ounce')) {
      kg = weight * OZ_TO_KG
    } else if (u === 'g' || u === 'gram' || u === 'grams') {
      kg = weight / 1000
    } else if (u === 'mg' || u.startsWith('milligram')) {
      kg = weight / 1e6
    } else {
      return { weight, weightUnit: unit }
    }
    const rounded = Math.round(kg * 10000) / 10000
    return { weight: rounded, weightUnit: 'kg' }
  }

  function extractSizeAndWeight() {
    const dim = extractDetailValue('Product Dimensions')
      || extractDetailValue('Package Dimensions')
      || extractDetailValue('Item Dimensions L x W')
      || extractDetailValue('Item Dimensions')
      || extractDetailValue('Size')
    const weightRaw = extractDetailValue('Item Weight') || extractDetailValue('Weight')
    let weight = null
    let weightUnit = null
    if (weightRaw) {
      const m = weightRaw.match(/([\d.]+)\s*([a-zA-Z]+)/)
      if (m) {
        weight = Number(m[1])
        const u = m[2].toLowerCase()
        if (u.startsWith('pound') || u === 'lbs' || u === 'lb') weightUnit = 'lb'
        else if (u.startsWith('ounce') || u === 'oz') weightUnit = 'oz'
        else if (u === 'kg' || u.startsWith('kilogram')) weightUnit = 'kg'
        else if (u === 'g' || u.startsWith('gram')) weightUnit = 'g'
        else if (u === 'mg' || u.startsWith('milligram')) weightUnit = 'mg'
        else weightUnit = m[2]
      }
    }
    const converted = toKg(weight, weightUnit)
    return { size: dim || null, weight: converted.weight, weightUnit: converted.weightUnit }
  }

  function extractCategoryPath() {
    const path = []
    qsa('#productDetails_detailBullets_sections1 a[href*="/bestsellers/"], #productDetails_detailBullets_sections1 a[href*="/gp/bestsellers/"]').forEach((a) => {
      const t = textOf(a)
      if (t && !/^see top/i.test(t) && !path.includes(t)) path.push(t)
    })
    qsa('#wayfinding-breadcrumbs_feature_div ul li a, #nav-subnav a.nav-a').forEach((a) => {
      const t = textOf(a)
      if (t && t.length < 80 && !path.includes(t)) path.push(t)
    })
    return path.slice(0, 6)
  }

  function extractVariants() {
    const list = []
    const seen = new Set()
    const nodes = qsa('#tp-inline-twister-dim-values-container li[data-asin], #twisterContainer li[data-asin], #variation_color_name li[data-asin], #variation_style_name li[data-asin], #variation_size_name li[data-asin]')
    nodes.forEach((li) => {
      const asin = (li.getAttribute('data-asin') || '').trim().toUpperCase()
      if (!asin || seen.has(asin)) return
      seen.add(asin)
      const img = qs('img.swatch-image, img.inline-twister-manual-load', li)
      const color = (img && (img.getAttribute('alt') || '').trim()) || textOf(qs('.swatch-title, .swatch-text', li)) || null
      const selected = li.classList.contains('a-button-selected')
        || !!qs('.a-button-selected', li)
        || li.getAttribute('data-initiallyselected') === 'true'
      list.push({ platformProductId: asin, color, selected })
    })
    return list
  }

  function cleanUrl(asin) {
    try {
      return `${location.origin}/dp/${asin}`
    } catch {
      return location.href.split('#')[0]
    }
  }

  function pageProductUrl(asin) {
    if (!asin) return location.href.split('#')[0]
    try {
      const pathMatch = (location.pathname || '').match(/\/(?:dp|gp\/product)\/([A-Z0-9]{8,})/i)
      if (pathMatch && pathMatch[1].toUpperCase() === asin.toUpperCase()) {
        return `${location.origin}${location.pathname}${location.search || ''}`.replace(/#.*$/, '')
      }
    } catch (_) { /* fall through */ }
    return cleanUrl(asin)
  }

  function shortErr(msg) {
    const s = (msg || '抓取失败').replace(/\s+/g, ' ').trim()
    if (/无法连接后端|Failed to fetch|NetworkError|HTTP 0/i.test(s)) return '后端未启动'
    if (/登录失败|请先在插件设置中登录/i.test(s)) return '连接失败'
    if (/Extension context invalidated|context invalidated/i.test(s)) return '请刷新页面'
    return s.length > 10 ? `失败·${s.slice(0, 8)}` : s
  }

  /** Scrape only the product currently shown on this page (1 item). */
  async function scrapeAmazonOne(onProgress, waitSellerSprite) {
    await ensureMarketplaceZip(onProgress)
    const pageAsin = extractAsin()
    if (!pageAsin) throw new Error('未识别到 ASIN，请打开商品详情页')

    const sellerSprite = await captureProductSellerSprite(pageAsin, onProgress, {
      waitSellerSprite: shouldWaitSellerSprite(waitSellerSprite)
    })
    if (isAmazonCaptchaPage() || extractAsin() !== pageAsin) {
      throw new Error('商品页已变化，请确认当前商品后重新抓取')
    }
    const mainPrice = extractMainPrice()
    const images = extractImages()
    const { size, weight, weightUnit } = extractSizeAndWeight()
    const variants = extractVariants()
    const current = variants.find((v) => v.platformProductId === pageAsin)
    const color = (current && current.color)
      || textOf(qs('#inline-twister-expanded-dimension-text-color_name'))
      || textOf(qs('#variation_color_name .selection'))
      || null

    return {
      platform: 'AMAZON',
      platformProductId: pageAsin,
      sku: pageAsin,
      title: extractTitle(),
      copywriting: extractBullets(),
      price: mainPrice.price,
      currency: mainPrice.currency || 'USD',
      size,
      color,
      weight,
      weightUnit,
      productUrl: pageProductUrl(pageAsin),
      purchaseUrl: pageProductUrl(pageAsin),
      imageUrls: images,
      categoryPath: extractCategoryPath(),
      source: 'browser-extension',
      selectedVariant: true,
      attrs: Object.assign({
        site: MARKETPLACE_ZIPS[String(location.hostname || '').toLowerCase()]?.site || 'US',
        captureMode: 'product-detail'
      }, sellerSprite)
    }
  }

  function listVariantAsins() {
    const pageAsin = extractAsin()
    const seen = new Set()
    const asins = []
    const push = (a) => {
      const x = (a || '').trim().toUpperCase()
      if (!x || seen.has(x)) return
      seen.add(x)
      asins.push(x)
    }
    if (pageAsin) push(pageAsin)
    extractVariants().forEach((v) => push(v.platformProductId))
    return asins.slice(0, MAX_VARIANTS)
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms))
  }

  function waitUntil(fn, timeoutMs) {
    return new Promise((resolve) => {
      const t0 = Date.now()
      const timer = setInterval(() => {
        let ok = false
        try { ok = !!fn() } catch (_) { /* ignore */ }
        if (ok) {
          clearInterval(timer)
          resolve(true)
        } else if (Date.now() - t0 > timeoutMs) {
          clearInterval(timer)
          resolve(false)
        }
      }, 250)
    })
  }

  function extractSearchCategoryPath() {
    const path = []
    qsa('#s-refinements h2, #departments .a-spacing-micro, .s-breadcrumb a, #nav-subnav a.nav-a').forEach((a) => {
      const t = textOf(a)
      if (t && t.length < 80 && !/^(department|filter|featuring|see more)$/i.test(t) && !path.includes(t)) {
        path.push(t)
      }
    })
    const label = textOf(qs('#nav-search-label-id, .s-desktop-toolbar h1, span.a-color-state'))
    if (label && label.length < 80 && !path.includes(label)) path.unshift(label)
    return path.slice(0, 6)
  }

  /** Keyword search only (`k=`); category browse has no keyword. */
  function extractSearchKeyword() {
    try {
      const raw = new URL(location.href).searchParams.get('k')
      if (raw != null && String(raw).trim()) return String(raw).trim()
    } catch (_) { /* ignore */ }
    const batchKw = restoreAmazonBatchContext()?.keyword
    if (batchKw != null && String(batchKw).trim()) return String(batchKw).trim()
    return ''
  }

  function extractPackQty(title) {
    const t = title || ''
    const patterns = [
      /pack\s+of\s+(\d+)/i,
      /(\d+)\s*-\s*packs?\b/i,
      /(\d+)\s*packs?\b/i,
      /(\d+)\s*-\s*counts?\b/i,
      /(\d+)\s*counts?\b/i,
      /(\d+)\s*(?:pcs|pieces?)\b/i,
      /set\s+of\s+(\d+)/i,
      /(\d+)\s*-\s*pieces?\b/i,
      /(\d+)\s*件装/
    ]
    for (const p of patterns) {
      const m = t.match(p)
      if (!m) continue
      const n = Number(m[1])
      if (n >= 1 && n <= 500) return n
    }
    return 1
  }

  function extractCardTitle(card) {
    const h2 = qs('h2 a span, h2 span.a-text-normal, h2 a, h2', card)
    const t = textOf(h2)
    if (t && !/^sponsored$/i.test(t)) return t
    const img = qs('img.s-image', card)
    if (img && img.getAttribute('alt')) return img.getAttribute('alt').trim()
    return ''
  }

  function extractCardRating(card) {
    const altEl = qs('i.a-icon-star-small .a-icon-alt, i.a-icon-star .a-icon-alt, span.a-icon-alt', card)
    let t = textOf(altEl)
    if (!t) {
      const labeled = qs('[aria-label*="out of 5"], [aria-label*="颗星"]', card)
      t = labeled ? (labeled.getAttribute('aria-label') || '') : ''
    }
    const m = String(t).match(/(\d+(?:\.\d+)?)\s*(?:out of|von|sur|de)\s*5/i)
      || String(t).match(/(\d+(?:\.\d+)?)\s*颗星/)
    if (m) {
      const n = Number(m[1])
      return Number.isFinite(n) ? n : null
    }
    const icon = qs('i.a-icon-star-small, i.a-icon-star', card)
    const cls = (icon && icon.className) || ''
    const cm = cls.match(/a-star-(?:small-)?(\d)(?:-(\d))?/)
    if (cm) {
      const whole = Number(cm[1])
      const frac = cm[2] ? Number(cm[2]) : 0
      return whole + frac / 10
    }
    return null
  }

  function parseReviewCount(raw) {
    const cleaned = String(raw || '').replace(/,/g, '').trim()
    if (!cleaned) return null
    const labeled = cleaned.match(/(\d+)\s*(?:ratings?|reviews?|条评论)/i)
    if (labeled) {
      const n = Number(labeled[1])
      return Number.isFinite(n) && n < 1e8 ? n : null
    }
    if (/^\d+$/.test(cleaned)) {
      const n = Number(cleaned)
      return Number.isFinite(n) && n < 1e8 ? n : null
    }
    return null
  }

  function extractCardReviews(card) {
    const labeled = qsa('[aria-label*="rating"], [aria-label*="review"], a[href*="customerReviews"]', card)
    for (const el of labeled) {
      const n = parseReviewCount(el.getAttribute('aria-label') || '') || parseReviewCount(textOf(el))
      if (n != null) return n
    }
    const underlined = qsa('.s-underline-text, span.a-size-base.s-underline-text', card)
    for (const el of underlined) {
      const n = parseReviewCount(textOf(el))
      if (n != null) return n
    }
    return null
  }

  function extractCardImage(card) {
    const img = qs('img.s-image, img[data-image-latency]', card)
    if (!img) return null
    let url = img.getAttribute('src') || ''
    const dyn = img.getAttribute('data-a-dynamic-image')
    if (dyn && dyn.startsWith('{')) {
      try {
        const keys = Object.keys(JSON.parse(dyn))
        if (keys.length) {
          url = keys.sort((a, b) => b.length - a.length)[0]
        }
      } catch (_) { /* ignore */ }
    }
    if (url) url = url.replace(/\._[A-Z0-9,_]+_\./gi, '._AC_SL500_.')
    return url && url.startsWith('http') ? url : null
  }

  function isSponsoredCard(card) {
    if (qs('.puis-sponsored-label-text, .puis-label-popover-default, [data-component-type="sp-sponsored-result"]', card)) {
      return true
    }
    const label = textOf(qs('.s-label-popover-default, span.a-color-secondary', card))
    if (/^sponsored$/i.test(label)) return true
    const aria = card.getAttribute('aria-label') || ''
    return /sponsored/i.test(aria)
  }

  function searchResultNodes() {
    const nodes = qsa('div[data-component-type="s-search-result"][data-asin], div.s-result-item[data-asin]')
    return nodes.filter((el) => {
      const asin = (el.getAttribute('data-asin') || '').trim()
      return /^[A-Z0-9]{8,}$/i.test(asin)
    })
  }

  function findSellerSpriteRoot(card) {
    if (!card) return null
    const asin = (card.getAttribute('data-asin') || '').trim().toUpperCase()
    if (!/^[A-Z0-9]{8,}$/.test(asin)) return null
    return findSellerSpriteProductRoot(asin) || qsa('.quick-view-ext', card).find((root) => {
      const named = root.closest('div[name^="seller-sprite-extension-quick-view-"]')
      return !named && root.closest('[data-component-type="s-search-result"][data-asin], .s-result-item[data-asin]') === card
    })
  }

  function isAmazonCaptchaPage() {
    const path = location.pathname || ''
    if (/validateCaptcha|validatecaptcha|errors\/validate|\/ap\/challenge/i.test(path)) return true
    if (/\/sorry\//i.test(path)) return true
    if (qs('#captchacharacters, form[action*="validateCaptcha"], form[action*="Captcha"], img[src*="captcha"]')) {
      return true
    }
    const challengeText = document.body?.innerText || ''
    if (/check the box to continue/i.test(challengeText) && /i am human/i.test(challengeText)) return true
    const h1 = textOf(qs('h1, .a-alert-heading, #captcha-title'))
    return /robot check|enter the characters|automated access|验证码|人机验证/i.test(h1)
  }

  function sellerSpriteLoginPrompt(root) {
    return /请(?:先)?登录|登录后|请(?:先)?登陆|登陆后|please\s+(?:log|sign)\s*in|开通会员/i.test(textOf(root))
  }

  function scrollSellerSpriteViewport() {
    window.scrollBy({ top: Math.max(1, Math.floor(window.innerHeight * 0.65)), behavior: 'smooth' })
  }

  function pageCanScrollDown() {
    const page = document.scrollingElement
    return page && page.scrollHeight - page.clientHeight - page.scrollTop > 2
  }

  function mergeSellerSpriteFields(previous, current) {
    if (!current) return previous
    const merged = { ...previous }
    for (const [key, value] of Object.entries(current)) {
      if (key === 'ssRawValues' && value && typeof value === 'object' && !Array.isArray(value)) {
        merged.ssRawValues = { ...merged.ssRawValues }
        for (const [field, raw] of Object.entries(value)) {
          if (!merged.ssRawValues[field] || !/^(?:loading|加载中|[-—]+|n\/?a$)/i.test(String(raw).trim())) merged.ssRawValues[field] = raw
        }
        continue
      }
      if (value != null && value !== '' && (!Array.isArray(value) || value.length)) {
        merged[key] = value
      }
    }
    return merged
  }

  function ssFieldsFromAttrs(attrs) {
    if (!attrs) return []
    const keys = [
      'brand', 'sellerName', 'sellerCountry', 'fulfillment', 'sellerCount',
      'bsrList', 'sales30dParent', 'sales30dChild', 'sales30dChildText', 'salesRevenue', 'fbaFee',
      'variantCount', 'ssPrice', 'primePrice', 'ssCurrency', 'ssRating', 'ssReviewCount',
      'launchDate', 'launchDays', 'organicKeywordCount', 'organicKeywordPct',
      'adKeywordCount', 'adKeywordPct'
    ]
    const fields = keys.filter((k) => {
      const v = attrs[k]
      if (v == null || v === '') return false
      if (Array.isArray(v) && !v.length) return false
      return true
    })
    if (attrs.ssRawValues && Object.keys(attrs.ssRawValues).length) fields.push('ssRawValues')
    if (attrs.launchLabel) fields.push('launchLabel')
    return fields
  }

  function withSellerSpriteStatus(attrs, status, message) {
    const hasData = Boolean(attrs?.sellerSprite)
    const complete = hasAllSellerSpriteMetrics(attrs)
    const statusMessage = complete ? '卖家精灵核心参数已齐'
      : hasData ? (status === 'timeout' ? '等待超时，已保留已读字段' : '已读取部分字段')
        : message
    return {
      ...attrs,
      sellerSprite: hasData,
      ssComplete: complete,
      ssMissingFields: status === 'skipped' ? [] : SS_REQUIRED_FIELDS.filter(([key, raw]) => !hasSellerSpriteMetric(attrs, key, raw)).map(([key]) => key),
      ssStatus: complete ? 'ok' : hasData ? 'partial' : status,
      ssMessage: statusMessage,
      ssFields: hasData ? ssFieldsFromAttrs(attrs) : []
    }
  }

  function hasSellerSpriteDemand(attrs) {
    return attrs?.sales30dParent != null || attrs?.sales30dChild != null
      || attrs?.salesRevenue != null || Boolean(attrs?.bsrList?.length)
  }

  function hasSellerSpriteMetric(attrs, key, rawKey) {
    const value = attrs?.[key]
    return key === 'launchDate' ? typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
      : typeof value === 'number' && Number.isFinite(value) && value >= 0
  }

  function hasSettledSellerSpriteMetrics(attrs) {
    return SS_REQUIRED_FIELDS.every(([key, rawKey]) => hasSellerSpriteMetric(attrs, key, rawKey)
      || /^(?:n\/?a|暂无数据|无数据|not available)$/i.test(String(attrs?.ssRawValues?.[rawKey] || '').trim()))
  }

  function hasAllSellerSpriteMetrics(attrs) {
    return SS_REQUIRED_FIELDS.every(([key, rawKey]) => hasSellerSpriteMetric(attrs, key, rawKey))
  }

  function summarizeSellerSprite(items) {
    const list = items || []
    const hit = list.filter((x) => x.attrs && x.attrs.ssComplete).length
    const partial = list.filter((x) => x.attrs && x.attrs.sellerSprite && !x.attrs.ssComplete).length
    if (hit === list.length && list.length > 0) return { hit, partial, total: list.length, status: 'ok' }
    if (hit > 0 || partial > 0) return { hit, partial, total: list.length, status: 'partial' }
    const statuses = list.map((x) => x.attrs && x.attrs.ssStatus).filter(Boolean)
    const status = statuses.find((s) => s === 'login' || s === 'absent' || s === 'timeout' || s === 'miss')
      || statuses[0]
      || 'absent'
    return { hit, partial, total: list.length, status }
  }

  function parseSsNaNumber(raw) {
    const t = String(raw || '').replace(/,/g, '').trim()
    if (!t || /^n\/?a$/i.test(t) || t === '-' || t === '—' || t === '--') return null
    const m = t.match(/^-?\d+(?:\.\d+)?(?=\s*(?:[+%]|件|个|$))/)
    if (!m) return null
    const n = Number(m[0])
    return Number.isFinite(n) ? n : null
  }

  function parseSsMoney(raw) {
    const match = String(raw || '').match(/-?\d[\d\s.,]*/)
    if (!match) return null
    let value = match[0].replace(/\s/g, '')
    const comma = value.lastIndexOf(',')
    const dot = value.lastIndexOf('.')
    if (comma >= 0 && dot >= 0) {
      const decimal = comma > dot ? ',' : '.'
      const group = decimal === ',' ? '.' : ','
      value = value.split(group).join('')
      if (decimal === ',') value = value.replace(',', '.')
    } else if (comma >= 0 || dot >= 0) {
      const separator = comma >= 0 ? ',' : '.'
      const pieces = value.split(separator)
      const decimals = pieces[pieces.length - 1].length
      const groupedThousands = decimals === 3 && pieces.length > 1 && pieces[0].length <= 3
      if (groupedThousands || decimals > 2) value = pieces.join('')
      else if (separator === ',') value = value.replace(',', '.')
    }
    const number = Number(value)
    return Number.isFinite(number) ? number : null
  }

  function sellerSpriteCurrency(raw) {
    const value = String(raw || '')
    if (/€/.test(value)) return 'EUR'
    if (/£/.test(value)) return 'GBP'
    if (/¥|￥/.test(value)) return 'JPY'
    const host = String(location.hostname || '').toLowerCase()
    if (/amazon\.co\.uk$/.test(host)) return 'GBP'
    if (/amazon\.(?:de|fr|it|es|nl|com\.be|se)$/.test(host)) return 'EUR'
    if (/amazon\.ca$/.test(host)) return 'CAD'
    if (/amazon\.co\.jp$/.test(host)) return 'JPY'
    if (/amazon\.com\.au$/.test(host)) return 'AUD'
    if (/amazon\.com\.mx$/.test(host)) return 'MXN'
    if (/amazon\.in$/.test(host)) return 'INR'
    if (/amazon\.sg$/.test(host)) return 'SGD'
    if (/amazon\.ae$/.test(host)) return 'AED'
    if (/amazon\.sa$/.test(host)) return 'SAR'
    if (/amazon\.pl$/.test(host)) return 'PLN'
    if (/amazon\.com\.br$/.test(host)) return 'BRL'
    return 'USD'
  }

  function ssValueByLabel(root, labelRe) {
    const titles = qsa('.word-title', root)
    for (const title of titles) {
      const lab = textOf(title).replace(/[:：]\s*$/, '').replace(/\s+/g, '').trim()
      const labSpaced = textOf(title).replace(/[:：]\s*$/, '').trim()
      if (!labelRe.test(lab) && !labelRe.test(labSpaced)) continue
      let sibling = title.nextElementSibling
      while (sibling && (
        (sibling.classList && (
          sibling.classList.contains('copy-text-btn')
          || /ext-icon|tiktok/i.test(sibling.className || '')
        ))
        || sibling.tagName === 'SVG'
      )) {
        sibling = sibling.nextElementSibling
      }
      if (sibling) {
        const v = textOf(sibling)
        if (v) return v
      }
      const parent = title.parentElement
      if (parent) {
        const preferred = qs('.seller-name, .grade-hover, .exts-color-blue, .exts-color-border-black', parent)
        if (preferred) {
          const v = textOf(preferred)
          if (v) return v
        }
        const stripped = textOf(parent).replace(textOf(title), '').trim()
        if (stripped) return stripped
      }
    }
    return ''
  }

  function ssTextFallback(root, patterns) {
    const blob = textOf(root)
    if (!blob) return ''
    for (const re of patterns) {
      const m = blob.match(re)
      if (m && m[1]) {
        return m[1].split(/\s+(?=(?:近30天销量|销售额|FBA费用|变体数|Prime价格|价格|评分|上架时间|自然搜索词|广告流量词)\s*[:：])/)[0]
          .replace(/\s*\|\s*.*$/, '')
          .trim()
      }
    }
    return ''
  }

  function parseSsCountPct(raw) {
    const t = String(raw || '').replace(/,/g, '')
    const m = t.match(/(\d+(?:\.\d+)?)\s*[（(]\s*([\d.]+)\s*%\s*[）)]/)
    if (m) {
      return { count: Number(m[1]), pct: Number(m[2]) }
    }
    return { count: parseSsNaNumber(t), pct: null }
  }

  function parseSsLaunch(raw) {
    const t = String(raw || '')
    const m = t.match(/(\d{4}-\d{2}-\d{2})\s*(?:[（(]\s*(\d+)\s*天\s*[）)])?/)
    if (!m) return { launchDate: null, launchDays: null }
    return {
      launchDate: m[1],
      launchDays: m[2] != null ? Number(m[2]) : null
    }
  }

  function parseSsRatingReviews(raw) {
    const t = String(raw || '').replace(/,/g, '')
    const m = t.match(/(\d+(?:\.\d+)?)\s*[\(（]\s*(\d+)\s*[\)）]/)
      || t.match(/(\d+(?:\.\d+)?)\s*[\/|]\s*(\d+)/)
    if (m) {
      return { rating: Number(m[1]), reviewCount: Number(m[2]) }
    }
    return { rating: parseSsNaNumber(t), reviewCount: null }
  }

  function parseSellerSpriteBsr(root) {
    const list = []
    qsa('.bsr-list-item', root).forEach((row) => {
      const rankText = textOf(qs('.rank-box', row)) || textOf(row)
      const rank = parseSsNaNumber(String(rankText).replace(/#/g, ''))
      const catEl = qs('.exts-color-blue', row)
      let category = textOf(catEl)
      if (!category) {
        const m = textOf(row).match(/\bin\s+(.+)$/i)
        category = m ? m[1].trim() : ''
      }
      if (rank != null || category) {
        list.push({ rank, category: category || null })
      }
    })
    return list
  }

  function parseSellerSpriteCard(card) {
    const root = findSellerSpriteRoot(card)
    if (!root) return null
    return parseSellerSpriteRoot(root)
  }

  function parseSellerSpriteRoot(root) {
    if (!root) return null
    const out = {}
    let brand = ssValueByLabel(root, /^品牌$/)
    if (!brand) brand = ssTextFallback(root, [/品牌\s*[:：]\s*([^\s|/]+)/])
    if (isSellerSpriteTextValue(brand)) out.brand = brand

    let sellerName = textOf(qs('.seller-name', root)) || ssValueByLabel(root, /^卖家$/)
    if (!sellerName || /^\d+$/.test(sellerName)) {
      const fb = ssTextFallback(root, [/卖家\s*[:：]\s*([^\d\s][^\s|/]*)/])
      if (fb) sellerName = fb
    }
    if (isSellerSpriteTextValue(sellerName) && !/^\d+$/.test(sellerName)) out.sellerName = sellerName

    const flag = qs('i.flag-icon[class*="flag-icon-"]', root)
    if (flag && flag.className) {
      const fm = String(flag.className).match(/flag-icon-([a-z]{2})\b/i)
      if (fm) out.sellerCountry = fm[1].toLowerCase()
    }

    const offerBtns = qsa('.offers-button', root)
    for (const btn of offerBtns) {
      const t = textOf(btn)
      const ship = t.match(/配送\s*[:：]\s*(\S+)/)
      if (ship) out.fulfillment = ship[1]
      const sellers = t.match(/卖家\s*[:：]\s*(\d+)/)
      if (sellers) out.sellerCount = Number(sellers[1])
    }
    if (!out.fulfillment) {
      const shipFb = ssTextFallback(root, [/配送\s*[:：]\s*(\S+)/])
      if (shipFb) out.fulfillment = shipFb
    }

    const bsrList = parseSellerSpriteBsr(root)
    if (bsrList.length) out.bsrList = bsrList

    const rawValues = {}
    let salesParent = ssValueByLabel(root, /^近30天销量\s*\(?\s*父体\s*\)?$/)
    if (!salesParent) {
      salesParent = ssTextFallback(root, [/近\s*30\s*天销量\s*[（(]?\s*父体\s*[）)]?\s*[:：]\s*([\d,]+(?:\+)?|N\/?A|[-–—]+)/i])
    }
    let salesChildRaw = ssValueByLabel(root, /^近30天销量\s*\(?\s*子体\s*\)?$/)
    if (!salesChildRaw) {
      salesChildRaw = ssTextFallback(root, [/近\s*30\s*天销量\s*[（(]?\s*子体\s*[）)]?\s*[:：]\s*([\d,]+(?:\+)?|N\/?A|[-–—]+)/i])
    }
    if (salesParent) rawValues.sales30dParent = salesParent
    if (salesChildRaw) rawValues.sales30dChild = salesChildRaw
    out.sales30dParent = parseSsNaNumber(salesParent)
    out.sales30dChild = parseSsNaNumber(salesChildRaw)
    if (salesChildRaw) {
      out.sales30dChildText = String(salesChildRaw).replace(/\s+/g, ' ').trim()
    }

    let revenueRaw = ssValueByLabel(root, /^销售额$/)
    if (!revenueRaw) revenueRaw = ssTextFallback(root, [/销售额\s*[:：]\s*([^|]+)/])
    if (revenueRaw) rawValues.salesRevenue = revenueRaw
    out.salesRevenue = parseSsMoney(revenueRaw)

    let fbaRaw = ssValueByLabel(root, /^FBA费用$/i)
    if (!fbaRaw) fbaRaw = ssTextFallback(root, [/FBA费用\s*[:：]\s*([^|]+)/i])
    if (fbaRaw) rawValues.fbaFee = fbaRaw
    out.fbaFee = parseSsMoney(fbaRaw)

    let variantRaw = ssValueByLabel(root, /^变体数$/)
    if (!variantRaw) variantRaw = ssTextFallback(root, [/变体数\s*[:：]\s*([\d,]+)/])
    if (variantRaw) rawValues.variantCount = variantRaw
    out.variantCount = parseSsNaNumber(variantRaw)

    const ssPriceRaw = ssValueByLabel(root, /^价格$/) || ssTextFallback(root, [/价格\s*[:：]\s*([^|]+)/])
    if (ssPriceRaw) rawValues.ssPrice = ssPriceRaw
    const ssPrice = parseSsMoney(ssPriceRaw)
    if (ssPrice != null) out.ssPrice = ssPrice
    const primePriceRaw = ssValueByLabel(root, /^Prime价格$/i) || ssTextFallback(root, [/Prime价格\s*[:：]\s*([^|]+)/i])
    if (primePriceRaw) rawValues.primePrice = primePriceRaw
    const primePrice = parseSsMoney(primePriceRaw)
    if (primePrice != null) out.primePrice = primePrice
    const moneyRaw = [revenueRaw, fbaRaw, ssPriceRaw, primePriceRaw].find(value => value && /€|£|¥|￥|\$/.test(value))
    if (out.salesRevenue != null || out.fbaFee != null || out.ssPrice != null || out.primePrice != null) {
      out.ssCurrency = sellerSpriteCurrency(moneyRaw)
    }

    const ratingRaw = ssValueByLabel(root, /^评分(?:\s*[（(]?\s*评分数\s*[）)]?)?$/)
      || ssTextFallback(root, [/评分(?:\s*[（(]?\s*评分数\s*[）)]?)?\s*[:：]\s*([\d.]+(?:\s*[（(][\d,]+[）)])?)/])
    if (ratingRaw) rawValues.ssRating = ratingRaw
    const rated = parseSsRatingReviews(ratingRaw)
    if (rated.rating != null) out.ssRating = rated.rating
    if (rated.reviewCount != null) out.ssReviewCount = rated.reviewCount

    const launchRaw = ssValueByLabel(root, /^上架时间$/)
      || ssTextFallback(root, [/上架时间\s*[:：]\s*(\d{4}-\d{2}-\d{2}(?:\s*[（(]\s*\d+\s*天\s*[）)])?(?:\s*(?:新品|new\s*release))?)/i])
    if (launchRaw) rawValues.launchDate = launchRaw
    const launch = parseSsLaunch(launchRaw)
    if (launch.launchDate) out.launchDate = launch.launchDate
    if (launch.launchDays != null) out.launchDays = launch.launchDays
    if (launchRaw && /新品|new\s*release/i.test(launchRaw)) out.launchLabel = /新品/.test(launchRaw) ? '新品' : 'New Release'

    const organicRaw = ssValueByLabel(root, /^自然搜索词$/)
      || ssTextFallback(root, [/自然搜索词\s*[:：]\s*([^|]+)/])
    if (organicRaw) rawValues.organicKeyword = organicRaw
    const organic = parseSsCountPct(organicRaw)
    if (organic.count != null) out.organicKeywordCount = organic.count
    if (organic.pct != null) out.organicKeywordPct = organic.pct

    const adRaw = ssValueByLabel(root, /^广告流量词$/)
      || ssTextFallback(root, [/广告流量词\s*[:：]\s*([^|]+)/])
    if (adRaw) rawValues.adKeyword = adRaw
    const ad = parseSsCountPct(adRaw)
    if (ad.count != null) out.adKeywordCount = ad.count
    if (ad.pct != null) out.adKeywordPct = ad.pct

    if (Object.keys(rawValues).length) out.ssRawValues = rawValues
    // A currency code or flag on its own does not indicate a loaded panel.
    if (!ssFieldsFromAttrs(out).some((key) => key !== 'ssCurrency' && key !== 'sellerCountry')) return null
    out.sellerSprite = true
    return out
  }

  function isSellerSpriteTextValue(value) {
    return Boolean(value) && !/^(?:[-–—]+|n\/?a|loading[.…]*|加载中[.…]*)$/i.test(value)
  }

  function findSellerSpriteProductRoot(asin) {
    if (!/^[A-Z0-9]{8,}$/.test(asin)) return null
    const named = qs(`div[name="seller-sprite-extension-quick-view-${asin}"]`)
    if (named) return qs('.quick-view-ext, .quick-view', named) || named
    return null
  }

  async function captureProductSellerSprite(asin, onProgress, options) {
    if (!shouldWaitSellerSprite(options && options.waitSellerSprite)) {
      return withSellerSpriteStatus(null, 'skipped', '未启用等待卖家精灵')
    }

    const originalScroll = window.scrollY
    const deadline = Date.now() + SS_DETAIL_LIMIT_MS
    let nextScrollAt = Date.now()
    let lastChangeAt = Date.now()
    let lastSignature = ''
    let collected = null
    let panelFound = false
    let login = false
    let scrolled = false
    let emptyPanelBottomAt = null
    const productDetails = qs('#productDetails_feature_div, #detailBullets_feature_div, #productDetails')

    try {
      while (Date.now() < deadline) {
        if (isAmazonCaptchaPage()) throw new Error('请先完成人机验证后点抓取')
        if (extractAsin() !== asin) throw new Error('当前 ASIN 已变化，请重新抓取')
        const now = Date.now()
        const root = findSellerSpriteProductRoot(asin)
        panelFound ||= Boolean(root)
        const attrs = parseSellerSpriteRoot(root)
        if (attrs) {
          collected = mergeSellerSpriteFields(collected, attrs)
          const signature = JSON.stringify(collected)
          if (signature !== lastSignature) {
            lastSignature = signature
            lastChangeAt = now
          }
        } else if (root && sellerSpriteLoginPrompt(root)) {
          login = true
          break
        }
        if (hasSettledSellerSpriteMetrics(collected)) break
        const anchor = root || productDetails
        if (!document.hidden && now >= nextScrollAt && pageCanScrollDown()
            && (!anchor || anchor.getBoundingClientRect().top > window.innerHeight * 0.5)) {
          scrollSellerSpriteViewport()
          scrolled = true
          nextScrollAt = now + SS_SCROLL_DWELL_MS
        }
        if (!panelFound && !pageCanScrollDown()) {
          emptyPanelBottomAt ??= now
          // Keep waiting until the per-product deadline.
        } else {
          emptyPanelBottomAt = null
        }
        onProgress?.(collected ? '正在读取卖家精灵字段…' : '等待卖家精灵参数…')
        await sleep(350)
      }
    } finally {
      if (scrolled && !isAmazonCaptchaPage() && extractAsin() === asin) {
        window.scrollTo({ top: originalScroll, behavior: 'instant' })
      }
    }

    const status = login ? 'login' : panelFound ? 'timeout' : 'absent'
    const message = login ? '卖家精灵未登录或需开通'
      : panelFound ? '等待超时，详情页未读取到卖家精灵字段'
        : '详情页未检测到匹配当前 ASIN 的卖家精灵面板'
    return withSellerSpriteStatus(collected, status, message)
  }

  function parseSearchCards(spriteByAsin, cards) {
    const categoryPath = extractSearchCategoryPath()
    const searchKeyword = extractSearchKeyword()
    const seen = new Set()
    const items = []
    cards.forEach((card) => {
      const asin = (card.getAttribute('data-asin') || '').trim().toUpperCase()
      if (!asin || seen.has(asin)) return
      seen.add(asin)
      const title = extractCardTitle(card)
      const priced = extractPriceFromRoot(card)
      const rating = extractCardRating(card)
      const reviewCount = extractCardReviews(card)
      const image = extractCardImage(card)
      const sponsored = isSponsoredCard(card)
      const prime = !!qs('.a-icon-prime, i[aria-label*="Prime"], .s-prime', card)
      const packQty = extractPackQty(title)
      const productUrl = cleanUrl(asin)
      const ssAttrs = spriteByAsin?.get(asin) || {}
      const mergedRating = rating != null ? rating : ssAttrs.ssRating
      const mergedReviews = reviewCount != null ? reviewCount : ssAttrs.ssReviewCount
      const mergedPrice = priced.price != null ? priced.price : ssAttrs.ssPrice
      const scored = scoreDropship({
        title,
        price: mergedPrice,
        currency: priced.currency,
        rating: mergedRating,
        reviewCount: mergedReviews,
        sponsored,
        sales30dParent: ssAttrs.sales30dParent,
        sellerCount: ssAttrs.sellerCount
      })
      const attrs = Object.assign({
        listingScore: scored.score,
        listingGrade: scored.grade,
        listingReasons: scored.reasons,
        listingMetricsSource: ssAttrs.sellerSprite ? 'Amazon + SellerSprite' : 'Amazon native fields',
        packQty,
        reviewCount: mergedReviews,
        rating: mergedRating,
        sponsored,
        prime,
        searchUrl: location.href.split('#')[0]
      }, ssAttrs)
      if (searchKeyword) attrs.keyword = searchKeyword
      items.push({
        platform: 'AMAZON',
        platformProductId: asin,
        sku: asin,
        title: title || `Amazon-${asin}`,
        copywriting: null,
        price: mergedPrice,
        currency: priced.currency || 'USD',
        size: null,
        color: null,
        weight: null,
        weightUnit: 'kg',
        productUrl,
        purchaseUrl: productUrl,
        imageUrls: image ? [image] : [],
        categoryPath,
        source: 'browser-extension-search',
        selectedVariant: false,
        attrs
      })
    })
    return items
  }

  function scoreDropship(card) {
    const rules = dropshipRules || DROPSHIP_DEFAULTS
    const reasons = []
    const title = card.title || ''
    let score = 70
    let grade = 'recommend'

    const hardBan = HARD_BAN_RE.test(title) || IP_BAN_RE.test(title) || (LIQUID_RE.test(title) && /ml|oz|fl\.?\s*oz|bottle/i.test(title))
    if (hardBan) {
      return { score: 5, grade: 'skip', reasons: ['禁售/品牌IP/液体或非铺货品'] }
    }
    if (AMAZON_BRAND_RE.test(title)) {
      return { score: 10, grade: 'skip', reasons: ['亚马逊自营品牌'] }
    }

    if (card.price == null) {
      reasons.push('无价格')
      grade = 'skip'
      score -= 40
    } else if (card.price < rules.minPrice || card.price > rules.maxPrice) {
      const currency = card.currency || marketplaceCurrency()
      reasons.push(`价格${card.price} ${currency}不在${rules.minPrice}-${rules.maxPrice} ${currency}`)
      if (card.price >= 5 && card.price <= 60) {
        grade = 'watch'
        score -= 15
      } else {
        grade = 'skip'
        score -= 35
      }
    } else {
      score += 10
    }

    const monthlySales = Number(card.sales30dParent)
    if (Number.isFinite(monthlySales) && monthlySales > 0) {
      const minMonthlySales = Math.max(0, Number(rules.minMonthlySales) || 0)
      if (monthlySales >= minMonthlySales * 10) {
        score += 8
        reasons.push(`父体近30天销量较高(${formatScoreNumber(monthlySales)})`)
      } else if (monthlySales >= minMonthlySales) {
        score += 5
        reasons.push(`父体近30天销量可观(${formatScoreNumber(monthlySales)})`)
      } else {
        score -= 10
        if (grade === 'recommend') grade = 'watch'
        reasons.push('父体近30天销量偏低')
      }
    }

    const sellerCount = Number(card.sellerCount)
    const maxSellerCount = Math.max(0, Number(rules.maxSellerCount) || 0)
    if (Number.isFinite(sellerCount) && sellerCount > maxSellerCount) {
      score -= sellerCount > maxSellerCount * 2 ? 8 : 4
      if (grade === 'recommend') grade = 'watch'
      reasons.push(sellerCount > maxSellerCount * 2 ? '在售卖家较多，竞争需核查' : '在售卖家偏多')
    }

    if (card.rating == null) {
      reasons.push('无评分')
      if (grade === 'recommend') grade = 'watch'
      score -= 10
    } else if (card.rating < 3.8) {
      reasons.push(`评分${card.rating}<3.8`)
      grade = 'skip'
      score -= 30
    } else if (card.rating < rules.minRating) {
      reasons.push(`评分${card.rating}<${rules.minRating}`)
      if (grade === 'recommend') grade = 'watch'
      score -= 10
    } else {
      score += Math.round((card.rating - 4) * 10)
    }

    const rc = card.reviewCount
    if (rc == null) {
      reasons.push('无评论数')
      if (grade === 'recommend') grade = 'watch'
      score -= 12
    } else if (rc < 20) {
      reasons.push('评论<20')
      grade = 'skip'
      score -= 25
    } else if (rc < rules.minReviews) {
      reasons.push(`评论<${rules.minReviews}`)
      if (grade === 'recommend') grade = 'watch'
      score -= 8
    } else if (rc > rules.maxReviews) {
      reasons.push('评论过多偏红海')
      if (grade === 'recommend') grade = 'watch'
      score -= 8
    } else {
      score += 10
    }

    if (card.sponsored) {
      reasons.push('广告位')
      score -= 8
    }

    if (grade === 'recommend' && !reasons.length) {
      reasons.push('价格/评分/评论均在铺货带')
    }

    return {
      score: Math.max(0, Math.min(100, score)),
      grade,
      reasons
    }
  }

  function formatScoreNumber(value) {
    return Number(value).toLocaleString('en-US', { maximumFractionDigits: 0 })
  }

  function gradeRank(grade) {
    if (grade === 'recommend') return 0
    if (grade === 'watch') return 1
    return 2
  }

  function sortSearchItems(items) {
    return items.slice().sort((a, b) => {
      const ga = gradeRank((a.attrs && a.attrs.listingGrade) || 'skip')
      const gb = gradeRank((b.attrs && b.attrs.listingGrade) || 'skip')
      if (ga !== gb) return ga - gb
      const sa = (a.attrs && a.attrs.listingScore) || 0
      const sb = (b.attrs && b.attrs.listingScore) || 0
      return sb - sa
    })
  }

  function findNextPageLink() {
    const next = qs('a.s-pagination-next')
    if (!next) return null
    if (next.classList.contains('s-pagination-disabled')) return null
    if (next.getAttribute('aria-disabled') === 'true') return null
    return next
  }

  function currentSearchPageNumber() {
    const selected = Number.parseInt(textOf(qs('.s-pagination-item.s-pagination-selected')), 10)
    if (Number.isFinite(selected) && selected > 0) return selected
    try {
      const queryPage = Number.parseInt(new URL(location.href).searchParams.get('page'), 10)
      if (Number.isFinite(queryPage) && queryPage > 0) return queryPage
    } catch (_) { /* use the first page */ }
    return 1
  }

  /** First N ASINs as a fingerprint so SPA page flips aren't treated as ready while DOM is stale. */
  function searchResultAsinFingerprint(limit = 8) {
    const asins = []
    for (const card of searchResultNodes()) {
      const asin = (card.getAttribute('data-asin') || '').trim().toUpperCase()
      if (!asin || asins.includes(asin)) continue
      asins.push(asin)
      if (asins.length >= limit) break
    }
    return asins.join('|')
  }

  function buildSearchPageUrl(pageNumber) {
    const page = Math.max(1, Number(pageNumber) || 1)
    try {
      const u = new URL(location.href)
      if (page <= 1) u.searchParams.delete('page')
      else u.searchParams.set('page', String(page))
      // Drop one-shot DMS flags if any linger
      u.searchParams.delete('rgt_auto')
      u.searchParams.delete('rgt_start_page')
      u.searchParams.delete('rgt_end_page')
      u.searchParams.delete('rgt_wait_ss')
      return u.toString()
    } catch (_) {
      return location.href
    }
  }

  async function waitForSearchPageContent(targetPage, previousFingerprint, timeoutMs = 15000) {
    const target = Math.max(1, Number(targetPage) || 1)
    const prev = previousFingerprint || ''
    const ready = await waitUntil(() => {
      if (isAmazonCaptchaPage()) return true
      if (currentSearchPageNumber() !== target) return false
      if (!searchResultNodes().length) return false
      const fp = searchResultAsinFingerprint()
      if (!fp) return false
      // First page or unknown previous: any results on the right page are enough.
      if (!prev) return true
      return fp !== prev
    }, timeoutMs)
    if (isAmazonCaptchaPage()) throw new Error('请先完成人机验证后点抓取')
    if (!ready) return false
    // Brief settle so late-replacing SPA cards finish swapping.
    await sleep(450 + Math.floor(Math.random() * 250))
    if (currentSearchPageNumber() !== target || !searchResultNodes().length) return false
    if (prev && searchResultAsinFingerprint() === prev) return false
    return true
  }

  async function collectCurrentSearchPage(btn, onBatchProgress, options) {
    if (isAmazonCaptchaPage()) {
      throw new Error('请先完成人机验证后点抓取')
    }

    const onProgress = (text) => {
      if (btn) setBtnState(btn, text, null, true)
    }

    const expectedPage = options && options.expectedPage != null
      ? Math.max(1, Number(options.expectedPage) || 1)
      : null
    if (expectedPage != null && currentSearchPageNumber() !== expectedPage) {
      onProgress(`等待第 ${expectedPage} 页结果…`)
      const ok = await waitUntil(() => {
        if (isAmazonCaptchaPage()) return true
        return currentSearchPageNumber() === expectedPage && searchResultNodes().length > 0
      }, 12000)
      if (isAmazonCaptchaPage()) throw new Error('请先完成人机验证后点抓取')
      if (!ok || currentSearchPageNumber() !== expectedPage) {
        throw new Error(`当前不是第 ${expectedPage} 页（实际第 ${currentSearchPageNumber()} 页）`)
      }
    }

    if (!searchResultNodes().length) {
      onProgress('等待搜索结果…')
      await waitUntil(() => isAmazonCaptchaPage() || searchResultNodes().length > 0, 8000)
    }
    if (isAmazonCaptchaPage()) throw new Error('请先完成人机验证后点抓取')
    if (!searchResultNodes().length) throw new Error('未读取到搜索结果，本页未完成')

    const waitSs = shouldWaitSellerSprite(options && options.waitSellerSprite)
    const site = marketplaceZipConfig()?.site
    const keyword = extractSearchKeyword()
    const searchUrl = location.href
    const originalScroll = window.scrollY
    const discovered = new Map()
    const pending = new Map()
    const products = new Map()
    const sprite = new Map()
    const skipped = new Set()
    let lastChange = Date.now()
    let bottomSince = 0
    let previousHeight = 0
    let lastProgress = 0
    const deadline = Date.now() + (waitSs ? 420000 : 90000)
    try {
      if (waitSs) window.scrollTo({ top: 0, behavior: 'instant' })
      while (Date.now() < deadline) {
        if (isAmazonCaptchaPage()) throw new Error('出现人机验证，本页未完成')
        if (currentSearchPageNumber() !== expectedPage || !sameAmazonSearchIntent(location.href, searchUrl)) {
          throw new Error('页码或关键词已变化，本页未完成')
        }
        if (document.hidden) {
          onProgress('请切回搜索页继续扫描')
          bottomSince = 0
          await sleep(500)
          continue
        }
        const unknown = []
        for (const card of searchResultNodes()) {
          const asin = card.getAttribute('data-asin').trim().toUpperCase()
          if (!discovered.has(asin)) {
            lastChange = Date.now()
            if (!options.seen.has(asin)) unknown.push(asin)
            else skipped.add(asin)
          }
          discovered.set(asin, card)
        }
        for (const ids of chunk(unknown, 100)) {
          const reply = await chrome.runtime.sendMessage({
            type: 'RGT_CANDIDATE_ASINS_EXISTS',
            payload: { platform: 'AMAZON', site, keyword, asins: ids, recordSearchHit: true }
          })
          if (!reply?.ok || !reply.data?.hitsRecorded || !Array.isArray(reply.data.existing)) {
            throw new Error(reply?.error || '后端未确认 ASIN 查重和关键词关联，本页未完成')
          }
          const existing = new Set(reply.data.existing)
          for (const asin of ids) {
            if (existing.has(asin)) skipped.add(asin)
            else pending.set(asin, null)
          }
        }
        const height = document.scrollingElement.scrollHeight
        const bottom = !waitSs || !pageCanScrollDown()
        if (!bottom || previousHeight !== height) bottomSince = 0
        previousHeight = height
        if (bottom && !bottomSince) bottomSince = Date.now()
        const settled = bottom && Date.now() - Math.max(bottomSince, lastChange) >= 2000
        const ready = []
        let waiting = false
        for (const [asin, since] of pending) {
          const card = discovered.get(asin)
          const rect = card.getBoundingClientRect()
          if (waitSs && !settled && card.isConnected && (rect.bottom < 0 || rect.top > window.innerHeight)) continue
          if (card.getAttribute('data-asin').trim().toUpperCase() !== asin) throw new Error('商品卡片 ASIN 已变化，请重试本页')
          const started = since ?? Date.now()
          if (since == null) pending.set(asin, started)
          if (waitSs) {
            const attrs = mergeSellerSpriteFields(sprite.get(asin), parseSellerSpriteCard(card))
            if (attrs) sprite.set(asin, attrs)
            if (!hasSettledSellerSpriteMetrics(attrs) && Date.now() - started < SS_SEARCH_TAIL_MS) {
              waiting = true
              continue
            }
          }
          if (!extractCardTitle(card)) {
            if (settled && Date.now() - started > 8000) throw new Error(`ASIN ${asin} 的商品卡片未加载完整，请重试本页`)
            continue
          }
          ready.push(card)
          pending.delete(asin)
        }
        for (const item of parseSearchCards(sprite, ready)) {
          item.attrs = withSellerSpriteStatus(item.attrs, waitSs ? 'timeout' : 'skipped',
            waitSs ? '本页等待结束，未读到完整卖家精灵字段' : '未启用等待卖家精灵')
          products.set(item.platformProductId, item)
        }
        if (settled && !pending.size && discovered.size && products.size + skipped.size === discovered.size) {
          return { products: [...products.values()], asins: [...discovered.keys()], skipped: skipped.size }
        }
        onProgress(`第 ${expectedPage} 页 · 已识别 ${discovered.size} · 跳过重复 ${skipped.size}`)
        if (onBatchProgress && Date.now() - lastProgress > 5000) {
          await onBatchProgress({ sellerSpriteReady: [...sprite.values()].filter(hasAllSellerSpriteMetrics).length, sellerSpriteTotal: waitSs ? products.size + pending.size : 0 })
          lastProgress = Date.now()
        }
        if (waitSs && !bottom && !waiting) scrollSellerSpriteViewport()
        await sleep(waitSs ? 400 : 200)
      }
      throw new Error(`第 ${expectedPage} 页未确认加载完整，请重试本页`)
    } finally {
      if (waitSs && sameAmazonSearchIntent(location.href, searchUrl)) window.scrollTo({ top: originalScroll, behavior: 'instant' })
    }
  }

  function restoreAmazonBatchContext() {
    if (activeAmazonBatchTask) return activeAmazonBatchTask
    try {
      const stored = sessionStorage.getItem(STORAGE_BATCH_CONTEXT)
      if (stored) activeAmazonBatchTask = JSON.parse(stored)
    } catch (_) { /* ignore */ }
    return activeAmazonBatchTask
  }

  function saveAmazonBatchContext(task) {
    activeAmazonBatchTask = task || null
    try {
      if (activeAmazonBatchTask) sessionStorage.setItem(STORAGE_BATCH_CONTEXT, JSON.stringify(activeAmazonBatchTask))
      else sessionStorage.removeItem(STORAGE_BATCH_CONTEXT)
    } catch (_) { /* ignore */ }
  }

  function searchJobStorageKey() {
    const task = restoreAmazonBatchContext()
    return task ? `${STORAGE_JOB}:${task.batchId}:${task.taskId}` : STORAGE_JOB
  }

  async function sendAmazonBatchTaskResult(ok, extra = {}) {
    const task = restoreAmazonBatchContext()
    if (!task) return false
    const response = await chrome.runtime.sendMessage({
      type: 'RGT_AMAZON_BATCH_TASK_FINISHED',
      payload: { batchId: task.batchId, taskId: task.taskId, ok, ...extra }
    })
    if (!response || !response.ok) throw new Error((response && response.error) || '批量任务状态回写失败')
    saveAmazonBatchContext(null)
    return true
  }

  async function saveSearchJob(job) {
    const key = searchJobStorageKey()
    await chrome.storage.local.set({
      [key]: { ...job, batchTask: activeAmazonBatchTask, at: Date.now() }
    })
  }

  async function clearSearchJob() {
    try {
      const keys = [STORAGE_JOB, searchJobStorageKey()]
      const ctx = restoreAmazonBatchContext()
      if (ctx?.batchId && ctx?.taskId) {
        keys.push(`${STORAGE_JOB}:${ctx.batchId}:${ctx.taskId}`)
      }
      await chrome.storage.local.remove([...new Set(keys)])
    } catch (_) { /* ignore */ }
  }

  /** Drop leftover batch sessionStorage so non-batch jobs use STORAGE_JOB; migrate any job blob. */
  async function clearStaleAmazonBatchContext() {
    const ctx = restoreAmazonBatchContext()
    if (!ctx) return
    try {
      if (ctx.batchId && ctx.taskId) {
        const batchKey = `${STORAGE_JOB}:${ctx.batchId}:${ctx.taskId}`
        const stored = await chrome.storage.local.get([batchKey])
        const job = stored && stored[batchKey]
        if (job && Array.isArray(job.items)) {
          const plain = await chrome.storage.local.get([STORAGE_JOB])
          if (!plain || !plain[STORAGE_JOB]) {
            await chrome.storage.local.set({ [STORAGE_JOB]: job })
          }
          await chrome.storage.local.remove(batchKey)
        }
      }
    } catch (_) { /* ignore */ }
    saveAmazonBatchContext(null)
  }

  function jobSnapshot(state, pageNumber) {
    const snap = {
      items: state.items,
      ingestedCount: state.ingestedCount,
      skippedCount: state.skippedCount,
      sellerSpriteCount: state.sellerSpriteCount,
      searchKeyword: extractSearchKeyword(),
      host: location.hostname,
      seenAsins: Array.from(state.seenAsins || []),
      pagesDone: state.pagesDone,
      pageNumber,
      startPage: state.startPage,
      endPage: state.endPage,
      enrichDp: !!state.enrichDp,
      waitSellerSprite: state.waitSellerSprite !== false
    }
    return snap
  }

  /**
   * After current page was scraped: hard-nav to the next page only.
   * Soft SPA "Next" is intentionally skipped — it often flips the badge before cards swap.
   */
  async function advanceToSearchPage(state) {
    if (isAmazonCaptchaPage()) {
      throw new Error('请先完成人机验证后点抓取')
    }
    const current = Number(state.pageNumber) || 1
    const targetPage = current + 1
    const endPage = Number(state.endPage) || 0
    if (endPage > 0 && targetPage > endPage) return false

    const next = findNextPageLink()
    const targetUrl = buildSearchPageUrl(targetPage)
    if (!next) {
      if (endPage === 0 && !qs('.s-pagination-next.s-pagination-disabled, .s-pagination-next[aria-disabled="true"]')) {
        throw new Error(`第 ${current} 页已保存，未能确认末页，请检查分页控件`)
      }
      return false
    }
    if (!targetUrl) return false

    await sleep(800 + Math.floor(Math.random() * 700))
    if (isAmazonCaptchaPage()) {
      throw new Error('请先完成人机验证后点抓取')
    }

    await saveSearchJob(jobSnapshot(state, targetPage))
    location.assign(targetUrl)
    return 'navigate'
  }

  function tsvEscape(v) {
    return String(v == null ? '' : v).replace(/\t/g, ' ').replace(/\r?\n/g, ' ')
  }

  function buildSearchTsv(items) {
    const header = ['grade', 'score', 'asin', 'title', 'price', 'currency', 'rating', 'reviews', 'packQty', 'sponsored', 'keyword', 'url', 'reasons']
    const lines = [header.join('\t')]
    sortSearchItems(items).forEach((it) => {
      const a = it.attrs || {}
      lines.push([
        a.listingGrade || '',
        a.listingScore == null ? '' : a.listingScore,
        it.platformProductId || '',
        it.title || '',
        it.price == null ? '' : it.price,
        it.currency || '',
        a.rating == null ? '' : a.rating,
        a.reviewCount == null ? '' : a.reviewCount,
        a.packQty == null ? '' : a.packQty,
        a.sponsored ? '1' : '0',
        a.keyword || '',
        it.productUrl || '',
        (a.listingReasons || []).join('; ')
      ].map(tsvEscape).join('\t'))
    })
    return lines.join('\n')
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch (_) {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.left = '-9999px'
      document.documentElement.appendChild(ta)
      ta.select()
      let ok = false
      try { ok = document.execCommand('copy') } catch (__) { /* ignore */ }
      ta.remove()
      return ok
    }
  }

  function gradeLabel(grade) {
    if (grade === 'recommend') return '建议铺货'
    if (grade === 'watch') return '观察'
    return '不建议'
  }

  function showSearchPanel(items, extra) {
    const old = document.getElementById(PANEL_ID)
    if (old) old.remove()
    const sorted = sortSearchItems(items)
    const rec = sorted.filter((x) => x.attrs && x.attrs.listingGrade === 'recommend')
    const watch = sorted.filter((x) => x.attrs && x.attrs.listingGrade === 'watch')
    const skip = sorted.filter((x) => !x.attrs || x.attrs.listingGrade === 'skip')
    const extraText = extra && extra.message ? extra.message : ''

    const panel = document.createElement('div')
    panel.id = PANEL_ID

    const head = document.createElement('div')
    head.className = 'rgt-panel-head'
    const title = document.createElement('div')
    title.className = 'rgt-panel-title'
    title.textContent = '铺货筛选结果'
    const close = document.createElement('button')
    close.type = 'button'
    close.className = 'rgt-panel-close'
    close.textContent = '×'
    close.addEventListener('click', () => panel.remove())
    head.appendChild(title)
    head.appendChild(close)

    const ssSum = summarizeSellerSprite(sorted)
    let ssText = `卖家精灵 ${ssSum.hit}/${ssSum.total}`
    if (ssSum.status === 'ok') ssText += ' · 已读取字段'
    else if (ssSum.status === 'partial') ssText += ` · 完整${ssSum.hit}，部分${ssSum.partial}`
    else if (ssSum.status === 'login') ssText += ' · 未登录'
    else if (ssSum.status === 'absent') ssText += ' · 未检测到插件'
    else if (ssSum.status === 'timeout') ssText += ' · 解析失败/超时'
    else if (ssSum.status === 'miss') ssText += ' · 未解析到字段'

    const summary = document.createElement('div')
    summary.className = 'rgt-panel-summary'
    const collectedCount = extra && extra.collectedCount != null ? Number(extra.collectedCount) : null
    const countText = collectedCount != null && collectedCount !== sorted.length
      ? `采集 ${collectedCount} · 新入库 ${sorted.length}`
      : `共 ${sorted.length}`
    summary.textContent = `${countText} · 建议 ${rec.length} · 观察 ${watch.length} · 不建议 ${skip.length} · ${ssText}${extraText ? ` · ${extraText}` : ''}`

    const actions = document.createElement('div')
    actions.className = 'rgt-panel-actions'
    const copyAll = document.createElement('button')
    copyAll.type = 'button'
    copyAll.textContent = '复制全部 TSV'
    copyAll.addEventListener('click', async () => {
      const ok = await copyText(buildSearchTsv(sorted))
      copyAll.textContent = ok ? '已复制' : '复制失败'
      setTimeout(() => { copyAll.textContent = '复制全部 TSV' }, 1600)
    })
    const copyRec = document.createElement('button')
    copyRec.type = 'button'
    copyRec.textContent = '复制建议款'
    copyRec.addEventListener('click', async () => {
      const ok = await copyText(buildSearchTsv(rec))
      copyRec.textContent = ok ? '已复制' : '复制失败'
      setTimeout(() => { copyRec.textContent = '复制建议款' }, 1600)
    })
    const openClean = document.createElement('button')
    openClean.type = 'button'
    openClean.textContent = '查看候选数据'
    openClean.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'RGT_OPEN_DMS_CLEAN' }).catch(() => {})
    })
    actions.appendChild(copyRec)
    actions.appendChild(copyAll)
    actions.appendChild(openClean)

    const list = document.createElement('div')
    list.className = 'rgt-panel-list'
    const show = rec.length ? rec.concat(watch) : sorted.slice(0, 40)
    show.forEach((it) => {
      const a = it.attrs || {}
      const row = document.createElement('a')
      row.className = `rgt-panel-row rgt-grade-${a.listingGrade || 'skip'}`
      row.href = it.productUrl || cleanUrl(it.platformProductId)
      row.target = '_blank'
      row.rel = 'noopener'
      const left = document.createElement('div')
      left.className = 'rgt-panel-row-main'
      const badge = document.createElement('span')
      badge.className = 'rgt-grade-badge'
      badge.textContent = gradeLabel(a.listingGrade)
      const name = document.createElement('span')
      name.className = 'rgt-panel-name'
      const pack = a.packQty && a.packQty > 1 ? ` · ${a.packQty}件装` : ''
      name.textContent = `${it.title || it.platformProductId}${pack}`
      left.appendChild(badge)
      left.appendChild(name)
      const meta = document.createElement('div')
      meta.className = 'rgt-panel-meta'
      const priceText = it.price != null ? `${it.currency === 'USD' ? '$' : ''}${it.price}` : '—'
      const ratingText = a.rating != null ? `★${a.rating}` : '无评分'
      const reviewText = a.reviewCount != null ? `${a.reviewCount}评` : '无评论'
      const bits = [`${it.platformProductId}`, priceText, ratingText, reviewText]
      if (a.brand) bits.push(a.brand)
      if (a.sales30dParent != null) bits.push(`销量${a.sales30dParent}`)
      if (a.fulfillment) bits.push(a.fulfillment)
      meta.textContent = bits.join(' · ')
      row.appendChild(left)
      row.appendChild(meta)
      list.appendChild(row)
    })

    panel.appendChild(head)
    panel.appendChild(summary)
    panel.appendChild(actions)
    panel.appendChild(list)
    document.documentElement.appendChild(panel)
  }

  function chunk(arr, size) {
    const out = []
    for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size))
    return out
  }

  async function ingestSearchItems(items, onProgress) {
    const inserted = new Set()
    let skipped = 0
    for (const group of chunk(items, 20)) {
      const result = await chrome.runtime.sendMessage({
        type: 'RGT_INGEST_BATCH',
        payload: { items: group }
      })
      if (!result || !result.ok) {
        throw new Error((result && result.error) || '入库失败')
      }
      const receipts = result.data?.items
      const expected = new Set(group.map(item => String(item.platformProductId || '').toUpperCase()))
      if (!Array.isArray(receipts) || receipts.length !== group.length || receipts.some(item =>
        item?.destination !== 'candidate-data' || item.candidateId == null
          || !expected.delete(String(item.platformProductId || '').toUpperCase())
      )) {
        throw new Error('后端未确认写入候选数据，请检查 RGT 后端版本')
      }
      for (const receipt of receipts) {
        if (receipt.skipped) skipped += 1
        else inserted.add(String(receipt.platformProductId).toUpperCase())
      }
      if (onProgress) await onProgress(inserted.size, skipped)
    }
    return { inserted, skipped }
  }

  async function readAmazonBatchControl() {
    try {
      const response = await chrome.runtime.sendMessage({ type: 'RGT_AMAZON_BATCH_CONTROL_STATE' })
      return response?.control || response?.batch?.status || null
    } catch (_) {
      return null
    }
  }

  function setBtnState(btn, text, cls, disabled) {
    btn.textContent = text
    btn.disabled = !!disabled
    btn.classList.remove('rgt-ok', 'rgt-err')
    if (cls) btn.classList.add(cls)
  }

  function setControlsDisabled(disabled) {
    const wrap = document.getElementById(WRAP_ID)
    if (!wrap) return
    wrap.querySelectorAll('button, input').forEach((el) => {
      el.disabled = !!disabled
    })
  }

  function updateBtnHint(btn) {
    if (!btn) return
    if (isSearchPage()) {
      const bits = ['Ctrl+B · 抓取搜索结果']
      if (enrichDp) bits.push('建议款进详情补重量')
      btn.title = bits.join(' · ')
      return
    }
    btn.title = includeVariants
      ? 'Ctrl+B · 勾选含变体：逐个打开变体页全字段入库'
      : 'Ctrl+B · 只抓当前页这 1 个商品'
  }

  async function loadPrefs() {
    try {
      const stored = await chrome.storage.local.get([STORAGE_KEY, STORAGE_ENRICH, STORAGE_RULES])
      includeVariants = !!stored[STORAGE_KEY]
      enrichDp = !!stored[STORAGE_ENRICH]
      const rules = stored[STORAGE_RULES]
      dropshipRules = Object.assign({}, DROPSHIP_DEFAULTS, rules && typeof rules === 'object' ? rules : {})
    } catch (_) {
      includeVariants = false
      enrichDp = false
      dropshipRules = Object.assign({}, DROPSHIP_DEFAULTS)
    }
  }

  async function saveIncludePref(value) {
    includeVariants = !!value
    try {
      await chrome.storage.local.set({ [STORAGE_KEY]: includeVariants })
    } catch (_) { /* ignore */ }
  }

  function normalizeSearchPageRange(startPage, endPage) {
    const start = Number.parseInt(startPage, 10)
    const end = Number.parseInt(endPage, 10)
    const safeStart = Number.isFinite(start) ? Math.max(1, start) : 1
    const requestedEnd = Number.isFinite(end) ? Math.max(0, end) : 0
    const safeEnd = requestedEnd > 0 && requestedEnd < safeStart ? safeStart : requestedEnd
    try {
      return { startPage: safeStart, endPage: safeEnd }
    } catch (_) {
      return { startPage: 1, endPage: 0 }
    }
  }

  async function saveEnrichPref(value) {
    enrichDp = !!value
    try {
      await chrome.storage.local.set({ [STORAGE_ENRICH]: enrichDp })
    } catch (_) { /* ignore */ }
  }

  async function sendIngestOne(item) {
    return chrome.runtime.sendMessage({ type: 'RGT_INGEST', payload: item })
  }

  async function runSingleScrape(btn) {
    const t0 = performance.now()
    const item = await scrapeAmazonOne((status) => {
      if (btn) setBtnState(btn, status, null, true)
    })
    let result
    try {
      result = await sendIngestOne(item)
    } catch (msgErr) {
      const m = msgErr && msgErr.message ? msgErr.message : String(msgErr)
      if (/context invalidated|receiving end does not exist/i.test(m)) {
        throw new Error('插件已更新，请刷新页面后重试')
      }
      throw msgErr
    }
    if (!result || !result.ok) {
      throw new Error((result && result.error) || '入库失败')
    }
    const ms = Math.round(performance.now() - t0)
    btn.title = `入库 1 条 · ${item.platformProductId} · ${ms}ms`
    setBtnState(btn, '抓取成功', 'rgt-ok', true)
  }

  async function runAllVariants(btn) {
    await ensureMarketplaceZip(status => setBtnState(btn, status, null, true))
    const asins = listVariantAsins()
    if (!asins.length) throw new Error('未识别到 ASIN')
    if (asins.length === 1) {
      await runSingleScrape(btn)
      return
    }
    const result = await chrome.runtime.sendMessage({
      type: 'RGT_SCRAPE_ALL_VARIANTS',
      payload: {
        asins,
        origin: location.origin, waitSellerSprite: shouldWaitSellerSprite()
      }
    })
    if (!result || !result.ok) {
      throw new Error((result && result.error) || '变体抓取失败')
    }
    const count = (result.data && result.data.count) || asins.length
    btn.title = `入库 ${count} 条变体`
    setBtnState(btn, '变体成功', 'rgt-ok', true)
  }

  async function finishSearchScrape(btn, items, doEnrich, resultMeta) {
    if (!items.length) throw new Error('未识别到搜索结果，请确认页面已加载完成')
    setBtnState(btn, '保存商品及搜索关键词...', null, true)
    const { inserted, skipped: skippedCount } = await ingestSearchItems(items, resultMeta?.onIngestProgress)
    const fresh = items.filter(item => inserted.has(String(item.platformProductId).toUpperCase()))
    const ingested = inserted.size
    const collectedCount = items.length
    const pageRange = resultMeta
      ? '第' + resultMeta.startPage + '–' + (resultMeta.endPage === 0 ? '末页' : resultMeta.endPage) + '页'
      : ''
    if (!fresh.length) {
      const msg = `采集 ${collectedCount} 条 · 均为已有商品` + (pageRange ? ` · ${pageRange}` : '')
      showSearchPanel(items, { message: msg, collectedCount })
      setBtnState(btn, '已同步', 'rgt-ok', true)
      return { ingested: 0, skipped: skippedCount }
    }
    const rec = fresh.filter((x) => x.attrs && x.attrs.listingGrade === 'recommend')
    const ssSummary = summarizeSellerSprite(fresh)
    let extraMsg = `采集 ${collectedCount} 条 · 新入库 ${ingested} 条`
    if (skippedCount) extraMsg += ` · 已有商品 ${skippedCount} 条`
    extraMsg += (pageRange ? ` · ${pageRange}` : '')
      + (resultMeta?.waitSellerSprite === false ? ' · 原生快速采集' : ' · 卖家精灵完整 ' + ssSummary.hit + '/' + fresh.length)
    if (doEnrich && rec.length) {
      if (isAmazonCaptchaPage()) {
        extraMsg += ' · 跳过补全(人机验证)'
      } else {
        setBtnState(btn, '详情补全中...', null, true)
        const cardAttrs = {}
        rec.forEach((it) => {
          cardAttrs[it.platformProductId] = it.attrs
        })
        const enrich = await chrome.runtime.sendMessage({
          type: 'RGT_ENRICH_ASINS',
          payload: {
            origin: location.origin,
            asins: rec.slice(0, MAX_ENRICH).map((x) => x.platformProductId),
            cardAttrs, waitSellerSprite: resultMeta?.waitSellerSprite
          }
        })
        if (!enrich || !enrich.ok) {
          extraMsg += ` · 补全失败:${(enrich && enrich.error) || '未知'}`
        } else {
          extraMsg += ` · 补全 ${enrich.data && enrich.data.count ? enrich.data.count : rec.length}`
        }
      }
    }
    showSearchPanel(fresh, { message: extraMsg, collectedCount })
    btn.title = extraMsg
    setBtnState(btn, `建议${rec.length}`, 'rgt-ok', true)
    return { ingested, skipped: skippedCount }
  }

  async function reportAmazonBatchProgress(task, progress) {
    if (!task) return null
    const response = await chrome.runtime.sendMessage({
      type: 'RGT_AMAZON_BATCH_PROGRESS',
      payload: { batchId: task.batchId, taskId: task.taskId, ...progress }
    })
    if (!response?.ok) throw new Error(response?.error || '批量任务已结束，请返回平台采集查看进度')
    return response
  }

  async function runSearchScrape(btn, existingJob) {
    if (isAmazonCaptchaPage()) {
      throw new Error('请先完成人机验证后点抓取')
    }
    const batchTask = existingJob?.batchTask || restoreAmazonBatchContext()
    if (batchTask) saveAmazonBatchContext(batchTask)
    let ingestedCount = existingJob?.ingestedCount || 0
    let skippedCount = existingJob?.skippedCount || 0
    let sellerSpriteCount = existingJob?.sellerSpriteCount || 0
    // Older checkpoints held pending full records until the last page.
    if (existingJob?.items?.length) {
      const legacy = await ingestSearchItems(existingJob.items)
      ingestedCount += legacy.inserted.size
      skippedCount += legacy.skipped
    }
    const seen = new Set(existingJob && Array.isArray(existingJob.seenAsins) ? existingJob.seenAsins : [])
    const currentPage = currentSearchPageNumber()
    const requestedRange = requestedSearchPageRange || { startPage: currentPage, endPage: currentPage }
    const pageRange = normalizeSearchPageRange(
      existingJob?.startPage ?? requestedRange.startPage,
      existingJob?.endPage ?? existingJob?.maxPages ?? requestedRange.endPage
    )
    requestedSearchPageRange = null
    const startPage = pageRange.startPage
    const endPage = pageRange.endPage
    const doEnrich = existingJob ? !!existingJob.enrichDp : enrichDp
    const waitSs = shouldWaitSellerSprite(
      existingJob && existingJob.waitSellerSprite != null
        ? existingJob.waitSellerSprite
        : (batchTask && batchTask.waitSellerSprite != null
          ? batchTask.waitSellerSprite
          : requestedWaitSellerSprite)
    )
    requestedWaitSellerSprite = waitSs
    let pagesDone = existingJob && existingJob.pagesDone ? Number(existingJob.pagesDone) : 0
    let pageNumber = currentPage
    const expectedPage = existingJob?.pageNumber ?? (existingJob ? startPage + pagesDone : null)
    if (expectedPage != null && currentPage !== expectedPage) {
      throw new Error(`翻页结果异常，预期第 ${expectedPage} 页，实际第 ${currentPage} 页`)
    }
    let lastPageNumber = startPage + pagesDone - 1
    let incomplete = ''

    // One-shot jump to start page (never empty-skip 1→2→3 without scraping).
    if (pageNumber < startPage) {
      setBtnState(btn, `跳到起始第 ${startPage} 页（到达后抓取）…`, null, true)
      await saveSearchJob(jobSnapshot({
        items: [], ingestedCount, skippedCount, sellerSpriteCount, seenAsins: seen, pagesDone: 0,
        startPage, endPage, enrichDp: doEnrich, waitSellerSprite: waitSs
      }, startPage))
      location.assign(buildSearchPageUrl(startPage))
      return 'pending'
    }

    if (!existingJob && pageNumber > startPage && !batchTask) {
      throw new Error('当前页码大于起始页，请先打开起始页，或调整起始页设置')
    }
    // Batch / resume mid-range: scrape current page first, then continue forward.
    if (pageNumber > startPage && (endPage > 0 && pageNumber > endPage)) {
      throw new Error(`当前第 ${pageNumber} 页已超出范围 ${startPage}–${endPage || '末'}`)
    }

    let pausedByControl = false
    let stoppedByControl = false
    while (endPage === 0 || pageNumber <= endPage) {
      const control = batchTask ? await readAmazonBatchControl() : null
      if (control === 'PAUSED') {
        pausedByControl = true
        break
      }
      if (control === 'FAILED' || control === 'COMPLETED') {
        stoppedByControl = true
        break
      }

      await saveSearchJob(jobSnapshot({
        items: [], ingestedCount, skippedCount, sellerSpriteCount, seenAsins: seen, pagesDone,
        startPage, endPage, enrichDp: doEnrich, waitSellerSprite: waitSs
      }, pageNumber))
      await ensureMarketplaceZip(status => setBtnState(btn, status, null, true))
      // Confirm every identified card before advancing the checkpoint.
      const page = await collectCurrentSearchPage(btn, batchTask
        ? info => reportAmazonBatchProgress(batchTask, { pagesDone, currentPage: pageNumber, ...info })
        : null, { expectedPage: pageNumber, waitSellerSprite: waitSs, seen })
      let added = 0
      if (page.products.length) {
        const saved = await finishSearchScrape(btn, page.products, doEnrich, { startPage: pageNumber, endPage: pageNumber, waitSellerSprite: waitSs })
        added = saved.ingested
        skippedCount += saved.skipped
        sellerSpriteCount += summarizeSellerSprite(page.products).hit
      }
      page.asins.forEach(asin => seen.add(asin))
      ingestedCount += added
      skippedCount += page.skipped
      pagesDone += 1
      lastPageNumber = pageNumber
      if (batchTask) {
        await reportAmazonBatchProgress(batchTask, {
          pagesDone,
          itemCount: seen.size,
          currentPage: pageNumber,
          pageAdded: added, ingestedCount, skippedCount
        })
      }

      const afterPageControl = batchTask ? await readAmazonBatchControl() : null
      if (afterPageControl === 'PAUSED' && !(endPage > 0 && pageNumber >= endPage)) {
        pausedByControl = true
        break
      }
      if (afterPageControl === 'FAILED' || afterPageControl === 'COMPLETED') {
        stoppedByControl = true
        break
      }
      if (endPage > 0 && pageNumber >= endPage) break

      // Phase B: hard-nav to next page only after this page counted.
      setBtnState(btn, `第 ${pageNumber} 页已完成，翻到第 ${pageNumber + 1} 页…`, null, true)
      const nav = await advanceToSearchPage({
        items: [], ingestedCount, skippedCount, sellerSpriteCount, seenAsins: seen, pagesDone, pageNumber,
        startPage, endPage, enrichDp: doEnrich, waitSellerSprite: waitSs
      })
      if (nav === 'navigate') return 'pending'
      if (!nav) {
        if (endPage > 0 && pageNumber < endPage) incomplete = `第 ${pageNumber} 页之后未找到下一页`
        break
      }
      pageNumber += 1
    }
    if (pausedByControl) {
      await saveSearchJob(jobSnapshot({
        items: [], ingestedCount, skippedCount, sellerSpriteCount, seenAsins: seen, pagesDone,
        startPage, endPage, enrichDp: doEnrich, waitSellerSprite: waitSs
      }, lastPageNumber + 1))
      if (batchTask) await sendAmazonBatchTaskResult(true, {
        paused: true, pagesDone, itemCount: seen.size, ingestedCount, skippedCount, sellerSpriteCount
      })
      setBtnState(btn, '已暂停', 'rgt-ok', false)
      return 'paused'
    }
    await clearSearchJob()
    if (batchTask) await sendAmazonBatchTaskResult(!incomplete && !stoppedByControl, {
      pagesDone, itemCount: seen.size, ingestedCount, skippedCount, sellerSpriteCount,
      cancelled: stoppedByControl,
      error: incomplete || (stoppedByControl ? '已停止' : '')
    })
    if (incomplete && !batchTask) throw new Error(incomplete)
    if (incomplete || stoppedByControl) {
      setBtnState(btn, incomplete || '已停止', 'rgt-err', false)
      return 'done'
    }
    setBtnState(btn, `已完成 ${pagesDone} 页 · 新增 ${ingestedCount} · 重复 ${skippedCount}`, 'rgt-ok', false)
    return 'done'
  }

  async function loadSearchJobForResume() {
    const keys = []
    const ctx = restoreAmazonBatchContext()
    if (ctx?.batchId && ctx?.taskId) {
      keys.push(`${STORAGE_JOB}:${ctx.batchId}:${ctx.taskId}`)
    }
    if (!ctx) keys.push(STORAGE_JOB)
    for (const key of keys) {
      try {
        const stored = await chrome.storage.local.get([key])
        const job = stored && stored[key]
        if (job && Array.isArray(job.items)) {
          if (job.at && Date.now() - Number(job.at) > SEARCH_JOB_TTL_MS) {
            await chrome.storage.local.remove(key)
            continue
          }
          return { key, job }
        }
      } catch (_) { /* try next */ }
    }
    return null
  }

  async function maybeResumeSearchJob() {
    if (!isSearchPage()) return false
    if (requestedSearchPageRange || scraping) return false
    const loaded = await loadSearchJobForResume()
    if (!loaded) return false
    const job = loaded.job
    if (job.host && (job.host !== location.hostname || job.searchKeyword !== extractSearchKeyword()
        || job.pageNumber !== currentSearchPageNumber())) return false
    if (job.batchTask) saveAmazonBatchContext(job.batchTask)
    const btn = document.getElementById(BTN_ID)
    if (!btn) return false
    scraping = true
    setBtnState(btn, `续抓第 ${currentSearchPageNumber()} 页…`, null, true)
    setControlsDisabled(true)
    try {
      const status = await runSearchScrape(btn, job)
      if (status === 'pending') return true
      setTimeout(() => {
        setBtnState(btn, '抓取本页', null, false)
        updateBtnHint(btn)
        setControlsDisabled(false)
        scraping = false
      }, 2200)
    } catch (e) {
      const full = e.message || String(e)
      if (isAmazonCaptchaPage()) {
        await reportManualVerification().catch(() => {})
      } else if (job.batchTask) {
        saveAmazonBatchContext(job.batchTask)
        sendAmazonBatchTaskResult(false, { error: full }).catch(() => {})
      }
      btn.title = full
      setBtnState(btn, shortErr(full), 'rgt-err', false)
      setControlsDisabled(false)
      scraping = false
    }
    return true
  }

  async function runAmazonBatchTask(payload) {
    if (!isSearchPage()) throw new Error('批量任务必须在 Amazon 搜索页运行')
    if (scraping) throw new Error('当前标签页正在采集')
    const actualKeyword = new URL(location.href).searchParams.get('k')?.trim().toLocaleLowerCase()
    if (!actualKeyword || actualKeyword !== String(payload?.keyword || '').trim().toLocaleLowerCase()) {
      throw new Error('搜索页关键词与批量任务不一致')
    }
    const task = {
      batchId: String(payload?.batchId || ''),
      taskId: String(payload?.taskId || ''),
      keyword: String(payload?.keyword || ''),
      startPage: Number(payload?.startPage) || 1,
      endPage: Number.isFinite(Number(payload?.endPage)) ? Number(payload.endPage) : 0,
      waitSellerSprite: shouldWaitSellerSprite(payload?.waitSellerSprite)
    }
    if (!task.batchId || !task.taskId) throw new Error('批量任务编号缺失')
    saveAmazonBatchContext(task)
    const checkpoint = (await loadSearchJobForResume())?.job
    if (checkpoint && await maybeResumeSearchJob()) return
    if (checkpoint?.host === location.hostname && checkpoint.searchKeyword === extractSearchKeyword() && checkpoint.pageNumber !== currentSearchPageNumber()) {
      location.assign(buildSearchPageUrl(checkpoint.pageNumber))
      return
    }
    requestedSearchPageRange = normalizeSearchPageRange(task.startPage, task.endPage)
    requestedWaitSellerSprite = task.waitSellerSprite
    const btn = document.getElementById(BTN_ID)
    if (!btn) throw new Error('搜索页采集按钮尚未就绪')

    scraping = true
    setBtnState(btn, '关键词批量采集中…', null, true)
    setControlsDisabled(true)
    try {
      const status = await runSearchScrape(btn)
      if (status === 'pending') return
      setTimeout(() => {
        setBtnState(btn, '抓取本页', null, false)
        updateBtnHint(btn)
        setControlsDisabled(false)
        scraping = false
      }, 2200)
    } catch (error) {
      const message = error?.message || String(error)
      if (isAmazonCaptchaPage()) await reportManualVerification().catch(() => {})
      else await sendAmazonBatchTaskResult(false, { error: message }).catch(() => {})
      btn.title = message
      setBtnState(btn, shortErr(message), 'rgt-err', false)
      setControlsDisabled(false)
      scraping = false
    }
  }

  /** DMS 打开链接带 rgt_auto=1：清参后由 ensureButton 触发一次自动抓取 */
  function consumeRgtAutoFlag() {
    try {
      const u = new URL(location.href)
      if (u.searchParams.get('rgt_auto') !== '1') return false
      const startPage = u.searchParams.get('rgt_start_page')
      const endPage = u.searchParams.get('rgt_end_page')
      if (startPage != null || endPage != null) {
        requestedSearchPageRange = normalizeSearchPageRange(startPage ?? 1, endPage ?? 0)
      }
      const waitSs = normalizeWaitSellerSprite(u.searchParams.get('rgt_wait_ss'))
      if (waitSs != null) requestedWaitSellerSprite = waitSs
      u.searchParams.delete('rgt_auto')
      u.searchParams.delete('rgt_start_page')
      u.searchParams.delete('rgt_end_page')
      u.searchParams.delete('rgt_wait_ss')
      const next = u.pathname + u.search + u.hash
      history.replaceState(null, '', next)
      return true
    } catch (_) {
      return false
    }
  }

  function scheduleAutoScrape() {
    setTimeout(() => {
      if (scraping) return
      if (!document.getElementById(BTN_ID)) return
      if (isAmazonCaptchaPage()) {
        const btn = document.getElementById(BTN_ID)
        if (btn) setBtnState(btn, '请先过人机验证', 'rgt-err', false)
        return
      }
      runScrape().catch(() => {})
    }, 2500)
  }

  async function runScrape() {
    if (scraping) return
    const product = isProductPage()
    const search = isSearchPage()
    if (!product && !search) return
    const btn = document.getElementById(BTN_ID)
    if (!btn) return

    if (isAmazonCaptchaPage()) {
      setBtnState(btn, '请先过人机验证', 'rgt-err', false)
      btn.title = '请先完成人机验证后点抓取'
      return
    }

    scraping = true
    if (search) {
      setBtnState(btn, '分页采集中…', null, true)
    } else {
      setBtnState(btn, includeVariants ? '变体抓取中...' : '抓取中...', null, true)
    }
    setControlsDisabled(true)
    try {
      if (!chrome.runtime || !chrome.runtime.id) {
        throw new Error('Extension context invalidated：请刷新页面后重试')
      }
      if (search) {
        const status = await runSearchScrape(btn)
        if (status === 'pending') return
      } else if (includeVariants) {
        await runAllVariants(btn)
      } else {
        await runSingleScrape(btn)
      }
      setTimeout(() => {
        setBtnState(btn, search ? '抓取本页' : '抓取数据', null, false)
        updateBtnHint(btn)
        setControlsDisabled(false)
        scraping = false
      }, 2200)
    } catch (e) {
      const full = e.message || String(e)
      btn.title = full
      setBtnState(btn, shortErr(full), 'rgt-err', false)
      setControlsDisabled(false)
      scraping = false
      setTimeout(() => {
        const b = document.getElementById(BTN_ID)
        if (b && !scraping) {
          setBtnState(b, isSearchPage() ? '抓取本页' : '抓取数据', null, false)
          updateBtnHint(b)
        }
      }, 3200)
    }
  }

  function isEditableTarget(el) {
    if (!el) return false
    const tag = (el.tagName || '').toLowerCase()
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return true
    if (el.isContentEditable) return true
    return !!(el.closest && el.closest('[contenteditable="true"]'))
  }

  function onHotkey(e) {
    if (!e) return
    const key = (e.key || '').toLowerCase()
    if (key !== 'b') return
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
    if (!isProductPage() && !isSearchPage()) return
    if (isEditableTarget(e.target)) return
    e.preventDefault()
    e.stopPropagation()
    runScrape()
  }

  function makeCheck(id, checked, title, labelText, onChange) {
    const label = document.createElement('label')
    label.className = 'rgt-variant-check'
    label.title = title
    const check = document.createElement('input')
    check.type = 'checkbox'
    check.id = id
    check.checked = checked
    check.addEventListener('change', () => onChange(check.checked))
    const span = document.createElement('span')
    span.textContent = labelText
    label.appendChild(check)
    label.appendChild(span)
    return label
  }

  function marketplaceZipConfig() {
    const host = (location.hostname || '').toLowerCase()
    if (MARKETPLACE_ZIPS[host]) return { host, ...MARKETPLACE_ZIPS[host] }
    const www = host.startsWith('www.') ? host : `www.${host}`
    if (MARKETPLACE_ZIPS[www]) return { host: www, ...MARKETPLACE_ZIPS[www] }
    // e.g. smile.amazon.com / amazon.com
    for (const key of Object.keys(MARKETPLACE_ZIPS)) {
      const base = key.replace(/^www\./, '')
      if (host === base || host.endsWith('.' + base) || host === key) {
        return { host: key, ...MARKETPLACE_ZIPS[key] }
      }
    }
    return null
  }

  function readGlowDeliveryText() {
    const read = selector => {
      const el = qsa(selector).find(visibleLocationElement)
      return textOf(el)
    }
    return ([read('#glow-ingress-line1'), read('#glow-ingress-line2')].filter(Boolean).join(' ')
      || read('#nav-global-location-popover-link') || read('#glow-ingress-block') || read('#nav-global-location-slot')).replace(/\s+/g, ' ').trim()
  }

  function normalizeZipToken(zip) {
    return String(zip || '').replace(/[\s-]+/g, '').toLowerCase()
  }

  function deliveryLooksOk(cfg, glowText) {
    const glow = String(glowText || '')
    if (cfg.site === 'US') {
      return /(?:^|\D)10001(?:\D|$)/.test(glow) && !cfg.neg?.test(glow)
    }
    const zipNorm = normalizeZipToken(cfg.zip)
    if (zipNorm && normalizeZipToken(glow).includes(zipNorm)) return true
    if (cfg.neg && cfg.neg.test(glow)) return false
    return cfg.pos?.test(glow) || false
  }

  function compatibleUsCity(cfg, glow) {
    return cfg.site === 'US' && !cfg.neg?.test(glow) && !/\b\d{5}\b/.test(glow)
      && /\b(?:new york|manhattan)\b/i.test(glow)
  }

  function zipSessionConfirmed(cfg) {
    try {
      const record = JSON.parse(sessionStorage.getItem('rgt-delivery-confirmed:' + (cfg.host || cfg.site)))
      return record?.zip === cfg.zip && Date.now() - record.at < 6 * 60 * 60 * 1000
    } catch (_) { return false }
  }

  function rememberZip(cfg) {
    try { sessionStorage.setItem('rgt-delivery-confirmed:' + (cfg.host || cfg.site), JSON.stringify({ zip: cfg.zip, at: Date.now() })) } catch (_) {}
  }

  function showZipToast(message) {
    const id = 'rgt-zip-toast'
    let el = document.getElementById(id)
    if (!el) {
      el = document.createElement('div')
      el.id = id
      el.style.cssText = [
        'position:fixed',
        'top:16px',
        'right:16px',
        'z-index:2147483646',
        'background:#9f1239',
        'color:#fff',
        'padding:8px 12px',
        'border-radius:8px',
        'font:12px/1.4 system-ui,sans-serif',
        'box-shadow:0 4px 14px rgba(0,0,0,.18)'
      ].join(';')
      document.documentElement.appendChild(el)
    }
    el.textContent = message
    clearTimeout(showZipToast._t)
    showZipToast._t = setTimeout(() => {
      if (el && el.parentNode) el.parentNode.removeChild(el)
    }, 2200)
  }

  function clickEl(el) {
    if (!el) return false
    try {
      el.click()
      return true
    } catch (_) {
      try {
        el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }))
        return true
      } catch (_) {
        return false
      }
    }
  }

  function setInputValue(input, value) {
    if (!input) return false
    const proto = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')
    if (proto && proto.set) proto.set.call(input, value)
    else input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  }

  const ZIP_INPUT_SELECTOR = [
    '#GLUXZipUpdateInput', '#GLUXZipUpdateInput_0', 'input[name="glowZipCode"]',
    '#GLUXZipInputSection input[type="text"]', '#GLUXZipInputSection input[type="tel"]'
  ].join(',')
  const ZIP_BUTTON_SELECTOR = 'button,input[type="submit"],input[type="button"],a,[role="button"]'

  function visibleLocationElement(el) {
    return Boolean(el?.isConnected && el.getClientRects().length &&
      !el.closest('[aria-hidden="true"],[hidden]') && getComputedStyle(el).visibility !== 'hidden')
  }

  function usableLocationElement(el) {
    return visibleLocationElement(el) && !el.disabled &&
      el.getAttribute('aria-disabled') !== 'true' && !el.closest('.a-button-disabled,[aria-disabled="true"]')
  }

  function findLocationDialog() {
    return qsa('.a-popover-modal,[role="dialog"],.a-popover').find(root =>
      visibleLocationElement(root) && (
        qsa(ZIP_INPUT_SELECTOR, root).some(visibleLocationElement) ||
        qsa('#GLUXConfirmClose,#GLUXHiddenShipToThisAddressDialog,[name="glowDoneButton"]', root).some(visibleLocationElement) ||
        /choose your location|select your location|delivery location/i.test(textOf(root))
      )
    ) || null
  }

  function findZipInput(root = document) {
    return qsa(ZIP_INPUT_SELECTOR, root).find(usableLocationElement) || null
  }

  function findLocationButton(root, selectors, label) {
    if (!root) return null
    for (const selector of selectors) {
      for (const match of qsa(selector, root)) {
        // Amazon's styled buttons often have an outer span and an inner native input.
        const button = match.matches(ZIP_BUTTON_SELECTOR)
          ? match : qsa(ZIP_BUTTON_SELECTOR, match).find(usableLocationElement)
        if (usableLocationElement(button)) return button
      }
    }
    return qsa(ZIP_BUTTON_SELECTOR, root).find(button =>
      usableLocationElement(button) &&
      label.test((button.value || button.getAttribute('aria-label') || textOf(button)).trim())
    ) || null
  }

  function findZipApplyButton(root) {
    return findLocationButton(root, [
      '#GLUXZipUpdate input', '#GLUXZipUpdate button', '#GLUXZipUpdate',
      'input[aria-labelledby="GLUXZipUpdate-announce"]', '#GLUXZipInputSection input[type="submit"]',
      '#GLUXZipInputSection .a-button-input'
    ], /^(apply|anwenden|appliquer|applica|aplicar|適用)$/i)
  }

  function findZipConfirmButton(root) {
    return findLocationButton(root, [
      '#GLUXConfirmClose', '[name="glowDoneButton"]',
      '#GLUXHiddenShipToThisAddressDialog .a-button-input'
    ], /^(done|continue|confirm|fertig|weiter|terminé|continuer|fine|continua|hecho|continuar|完了|続行)$/i)
  }

  function readZipError(root) {
    if (!root) return ''
    return qsa('#GLUXZipError,#GLUXZipUpdateInputError,.a-alert-error,[role="alert"]', root)
      .filter(visibleLocationElement).map(textOf).find(Boolean) || ''
  }

  async function openGlowAddressPopover() {
    if (findLocationDialog()) return true
    const trigger = await waitUntil(() => [
      '#nav-global-location-popover-link', '#glow-ingress-block', '#nav-global-location-slot'
    ].some(selector => usableLocationElement(qs(selector))), 8000)
    if (!trigger) return false
    const link = [
      '#nav-global-location-popover-link', '#glow-ingress-block', '#nav-global-location-slot'
    ].map(selector => qs(selector)).find(usableLocationElement)
    if (!clickEl(link)) return false
    return waitUntil(() => Boolean(findLocationDialog()), 10000)
  }

  async function applyMarketplaceZip(cfg, onProgress) {
    let submitted = false
    const verified = () => {
      const glow = readGlowDeliveryText()
      return deliveryLooksOk(cfg, glow) || ((submitted || zipSessionConfirmed(cfg)) && compatibleUsCity(cfg, glow))
    }
    if (verified() && !findLocationDialog()) return true
    onProgress?.(`正在设置送达邮编 ${cfg.zip}…`)
    if (!await openGlowAddressPopover()) throw new Error('未找到配送地址弹窗')

    const ready = await waitUntil(() => {
      const root = findLocationDialog()
      return Boolean(root && (findZipInput(root) || findZipConfirmButton(root)))
    }, 8000)
    if (!ready) throw new Error('配送地址弹窗未加载完成')

    let root = findLocationDialog()
    // A confirmation step may already be open after a previous Apply.
    const input = findZipInput(root)
    if (input && !verified()) {
      input.focus()
      setInputValue(input, cfg.zip)
      input.blur()
      const applyReady = await waitUntil(() => Boolean(findZipApplyButton(findLocationDialog())), 5000)
      if (!applyReady) throw new Error('邮编 Apply 按钮不可用')
      root = findLocationDialog()
      const oldConfirm = findZipConfirmButton(root)
      if (!clickEl(findZipApplyButton(root))) throw new Error('无法点击邮编 Apply')
      onProgress?.(`等待邮编 ${cfg.zip} 生效…`)

      const submittedAt = Date.now()
      const accepted = await waitUntil(() => {
        const dialog = findLocationDialog()
        if (isAmazonCaptchaPage() || readZipError(dialog) || verified()) return true
        if (!dialog) return false
        const confirm = findZipConfirmButton(dialog)
        // Some versions replace the form with Continue, others keep the original Done.
        if (confirm && (confirm !== oldConfirm || !findZipInput(dialog))) return true
        const busy = qsa('[aria-busy="true"],.a-spinner', dialog).some(visibleLocationElement)
        return Boolean(confirm && !busy && Date.now() - submittedAt >= 2500)
      }, 12000)
      if (isAmazonCaptchaPage()) throw new Error('配送地址设置遇到人机验证')
      const error = readZipError(findLocationDialog())
      if (error) throw new Error(`邮编设置失败：${error}`)
      if (!accepted) throw new Error('点击 Apply 后未收到配送地址确认')
      submitted = true
    }

    // There can be a second confirmation popover; only click visible action buttons.
    for (let step = 0; step < 2; step++) {
      root = findLocationDialog()
      if (!root) break
      const confirm = findZipConfirmButton(root)
      if (!confirm) break
      if (!clickEl(confirm)) throw new Error('无法点击配送地址确认按钮')
      await waitUntil(() => {
        const dialog = findLocationDialog()
        return !dialog || findZipConfirmButton(dialog) !== confirm || isAmazonCaptchaPage()
      }, 6000)
    }

    const applied = await waitUntil(() => verified() && !findLocationDialog(), 12000)
    if (!applied) throw new Error(`页面未确认目标邮编 ${cfg.zip}，当前送达位置：${readGlowDeliveryText() || '未读取到'}`)
    // Allow Amazon to refresh pricing/results after the location header changes.
    await sleep(600)
    if (!verified() || findLocationDialog()) throw new Error('配送地址尚未稳定')
    return true
  }

  async function ensureMarketplaceZip(onProgress) {
    const cfg = marketplaceZipConfig()
    if (!cfg || !(isProductPage() || isSearchPage())) return
    // Pre-opened keyword tabs must not compete to change the shared delivery address.
    if (zipEnsurePromise) return zipEnsurePromise
    const verified = () => {
      const glow = readGlowDeliveryText()
      return !findLocationDialog() && (deliveryLooksOk(cfg, glow) || (zipSessionConfirmed(cfg) && compatibleUsCity(cfg, glow)))
    }
    if (verified()) { rememberZip(cfg); return }
    zipEnsurePromise = (async () => {
      if (document.hidden) {
        const ready = await waitUntil(() => !document.hidden || verified(), 15000)
        if (verified()) return
        if (!ready) {
          throw new Error(`请切回 Amazon 标签页完成邮编 ${cfg.zip} 设置后重试`)
        }
      }
      let error
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await applyMarketplaceZip(cfg, onProgress)
          rememberZip(cfg)
          showZipToast(`已切换送达邮编 ${cfg.zip}`)
          return
        } catch (err) {
          error = err
          if (isAmazonCaptchaPage()) break
          if (attempt === 0) {
            onProgress?.('配送地址未确认，正在重试…')
            await sleep(800)
          }
        }
      }
      throw new Error(`无法确认送达邮编 ${cfg.zip}：${error?.message || '设置失败'}`)
    })()
    try {
      return await zipEnsurePromise
    } finally {
      zipEnsurePromise = null
    }
  }

  async function initializeAmazonSearchPage(auto) {
    const response = await chrome.runtime.sendMessage({ type: 'RGT_AMAZON_BATCH_TAB_READY' })
    if (!response?.ok) throw new Error(response?.error || '无法读取批量关键词状态')
    const task = response && response.task
    if (task) {
      saveAmazonBatchContext(task)
      if (task.status === 'RUNNING') {
        const resumed = await maybeResumeSearchJob()
        // Resume failed (e.g. hard-nav): still scrape CURRENT page in range — never only flip.
        if (!resumed && !scraping) await runAmazonBatchTask(task)
        return
      }
      await chrome.runtime.sendMessage({
        type: 'RGT_AMAZON_BATCH_READY',
        payload: { batchId: task.batchId, taskId: task.taskId }
      })
      return
    }

    // No live batch for this tab — drop stale session context so job key stays STORAGE_JOB.
    await clearStaleAmazonBatchContext()
    const resumed = await maybeResumeSearchJob()
    if (auto && !resumed && !scraping) scheduleAutoScrape()
  }

  let reportedManualVerification = false
  async function reportManualVerification() {
    if (!isAmazonCaptchaPage()) return false
    if (!reportedManualVerification) {
      reportedManualVerification = true
      try { await chrome.runtime.sendMessage({ type: 'RGT_AMAZON_MANUAL_VERIFICATION' }) } catch (_) { reportedManualVerification = false }
    }
    return true
  }

  async function ensureButton() {
    if (await reportManualVerification()) return
    const product = isProductPage()
    const search = isSearchPage()
    if (!product && !search) {
      const old = document.getElementById(WRAP_ID)
      if (old) old.remove()
      return
    }
    restoreAmazonBatchContext()
    const existing = document.getElementById(WRAP_ID)
    const wantMode = product ? 'product' : 'search'
    if (existing) {
      if (existing.getAttribute('data-rgt-mode') === wantMode) {
        const auto = consumeRgtAutoFlag()
        if (auto && !scraping) scheduleAutoScrape()
        return
      }
      existing.remove()
    }

    await loadPrefs()

    const wrap = document.createElement('div')
    wrap.id = WRAP_ID
    wrap.setAttribute('data-rgt-mode', wantMode)
    if (search) wrap.classList.add('rgt-search-wrap')

    const row = document.createElement('div')
    row.className = 'rgt-crawl-row'

    if (product) {
      row.appendChild(makeCheck(
        CHECK_ID,
        includeVariants,
        '勾选后抓取全部颜色/样式变体',
        '含变体',
        (v) => {
          saveIncludePref(v)
          updateBtnHint(document.getElementById(BTN_ID))
        }
      ))
    } else {
      row.appendChild(makeCheck(
        ENRICH_ID,
        enrichDp,
        '仅对「建议铺货」打开详情页补重量/尺寸，间隔 1.5–3 秒',
        '进详情',
        (v) => {
          saveEnrichPref(v)
          updateBtnHint(document.getElementById(BTN_ID))
        }
      ))
    }

    const btn = document.createElement('button')
    btn.id = BTN_ID
    btn.type = 'button'
    btn.textContent = search ? '抓取本页' : '抓取数据'
    updateBtnHint(btn)
    btn.addEventListener('click', () => runScrape())

    row.appendChild(btn)
    wrap.appendChild(row)

    const hint = document.createElement('div')
    hint.className = 'rgt-hotkey-hint'
    hint.textContent = 'Ctrl+B'
    wrap.appendChild(hint)

    document.documentElement.appendChild(wrap)
    const auto = consumeRgtAutoFlag()
    if (search) {
      initializeAmazonSearchPage(auto).catch((error) => {
        console.warn('[RGT] Amazon search initialization failed:', error?.message || error)
        if (auto) scheduleAutoScrape()
      })
    } else if (auto) {
      scheduleAutoScrape()
    } else {
      maybeResumeSearchJob().catch(() => {})
    }
  }

  // Respond to background when scraping a variant tab
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message) return false
    if (message.type === 'RGT_SCRAPE_PAGE') {
      scrapeAmazonOne(undefined, message.waitSellerSprite)
        .then((item) => sendResponse({ ok: true, item }))
        .catch((e) => sendResponse({ ok: false, error: e.message || String(e) }))
      return true
    }
    if (message.type === 'RGT_AMAZON_BATCH_RUN') {
      const task = message.payload
      if (!isSearchPage() || !task?.batchId || !task.taskId || !document.getElementById(BTN_ID)) {
        sendResponse({ ok: false, error: '搜索页采集按钮尚未就绪' })
        return false
      }
      if (scraping) {
        const sameTask = restoreAmazonBatchContext()?.taskId === task.taskId
        sendResponse({ ok: sameTask, error: sameTask ? undefined : '当前标签页正在采集' })
        return false
      }
      runAmazonBatchTask(message.payload).catch((error) => {
        sendAmazonBatchTaskResult(false, { error: error.message || String(error) }).catch(() => {})
      })
      sendResponse({ ok: true })
      return false
    }
    return false
  })

  document.addEventListener('keydown', onHotkey, true)

  ensureButton()
  let last = location.href
  setInterval(() => {
    if (isAmazonCaptchaPage()) { reportManualVerification().catch(() => {}); return }
    if (reportedManualVerification) {
      reportedManualVerification = false
      if (isSearchPage() && !scraping) {
        if (document.getElementById(BTN_ID)) initializeAmazonSearchPage(false).catch(() => {})
        else ensureButton().catch(() => {})
      }
      return
    }
    if (location.href === last) return
    last = location.href
    if (scraping) return
    const wrap = document.getElementById(WRAP_ID)
    const want = isProductPage() ? 'product' : (isSearchPage() ? 'search' : '')
    const mode = wrap && wrap.getAttribute('data-rgt-mode')
    if (want && mode === want) return
    if (wrap) wrap.remove()
    const panel = document.getElementById(PANEL_ID)
    if (panel && !want) panel.remove()
    ensureButton()
  }, 800)
})()
