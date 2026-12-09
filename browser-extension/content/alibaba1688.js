(function () {
  const BTN_ID = 'rgt-crawl-btn'
  const WRAP_ID = 'rgt-crawl-wrap'
  const STATUS_ID = 'rgt-1688-status'

  let scraping = false

  function textOf(el) {
    return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : ''
  }

  function qs(sel, root) {
    return (root || document).querySelector(sel)
  }

  function qsa(sel, root) {
    return Array.from((root || document).querySelectorAll(sel))
  }

  function isOfferDetailPage() {
    const href = location.href || ''
    const path = location.pathname || ''
    if (/\/offer\/\d+\.html/i.test(path)) return true
    if (/detail\.1688\.com/i.test(location.hostname) && /\d{6,}/.test(path)) return true
    if (/offerId=\d+/i.test(href)) return true
    return false
  }

  function isImageSearchPage() {
    const href = (location.href || '').toLowerCase()
    return href.includes('youyuan') || href.includes('imagesearch') || href.includes('tab=imagesearch')
  }

  function isImageSearchResultPage() {
    return isImageSearchPage() && /imageId=\d+/i.test(location.href || '')
  }

  function autoScrapeStorageKey() {
    const m = (location.href || '').match(/imageId=(\d+)/i)
    return `rgt_1688_top3_auto_${m ? m[1] : 'none'}`
  }

  /** Read DMS match context from 图搜结果 URL query (rgtJobId / rgtAsin / rgtRawId). */
  function readMatchContextFromUrl() {
    try {
      const u = new URL(location.href)
      const jobIdRaw = u.searchParams.get('rgtJobId')
      const asin = (u.searchParams.get('rgtAsin') || '').trim().toUpperCase()
      const rawIdRaw = u.searchParams.get('rgtRawId')
      const jobId = jobIdRaw != null && /^\d+$/.test(jobIdRaw) ? Number(jobIdRaw) : null
      const sourceRawId = rawIdRaw != null && /^\d+$/.test(rawIdRaw) ? Number(rawIdRaw) : null
      return {
        jobId,
        sourceAsin: asin || null,
        sourceRawId
      }
    } catch (_) {
      return { jobId: null, sourceAsin: null, sourceRawId: null }
    }
  }

  function parseOfferIdFromCard(card) {
    if (!card) return ''
    const extras = qsa('[data-extra]', card)
    for (const el of extras) {
      const raw = el.getAttribute('data-extra')
      if (!raw) continue
      const obj = safeJsonParse(raw)
      if (obj && obj.offerId != null && /^\d{6,}$/.test(String(obj.offerId))) {
        return String(obj.offerId)
      }
      const m = String(raw).match(/"offerId"\s*:\s*"?(\d{6,})"?/)
      if (m) return m[1]
    }
    const aplusNodes = [card, ...qsa('[data-aplus-report]', card)]
    for (const el of aplusNodes) {
      const report = el.getAttribute && el.getAttribute('data-aplus-report')
      if (!report) continue
      const m = String(report).match(/object_id@(\d{6,})/)
      if (m) return m[1]
    }
    const renderKey =
      card.getAttribute('data-renderkey') ||
      (qs('[data-renderkey]', card) && qs('[data-renderkey]', card).getAttribute('data-renderkey'))
    if (renderKey) {
      const m = String(renderKey).match(/_(\d{6,})$/)
      if (m) return m[1]
    }
    return ''
  }

  function collectOfferCards() {
    const byTracker = qsa('[data-tracker="offer"]')
    if (byTracker.length) return byTracker
    const indexed = qsa('[data-index]')
    return indexed.filter((el) => {
      const html = el.innerHTML || ''
      const cls = el.className || ''
      return (
        /searchOfferItem|offerListLayoutWrapper/i.test(html) ||
        /searchOfferItem|offerListLayoutWrapper/i.test(cls) ||
        !!qs('[data-extra], [data-aplus-report], [data-renderkey]', el)
      )
    })
  }

  function parseTitleFromCard(card) {
    if (!card) return ''
    const sels = [
      '[class*="title"]',
      '[class*="Title"]',
      'a[title]',
      '[title]'
    ]
    for (const sel of sels) {
      const el = qs(sel, card)
      if (!el) continue
      const t = (el.getAttribute('title') || textOf(el) || '').trim()
      if (t && t.length >= 4 && !/^\d+$/.test(t)) return t.slice(0, 200)
    }
    const t = textOf(card)
    return t ? t.slice(0, 120) : ''
  }

  function parseImageFromCard(card) {
    if (!card) return ''
    const imgs = qsa('img', card)
    for (const img of imgs) {
      const raw =
        img.getAttribute('data-src') ||
        img.getAttribute('data-lazy-src') ||
        img.getAttribute('src') ||
        img.currentSrc ||
        ''
      const u = normalizeImageUrl(raw)
      if (u) return u
    }
    return ''
  }

  /** @returns {{ offerId: string, title?: string, imageUrl?: string }[]} */
  function collectTopOffers(n) {
    const limit = Math.max(1, Number(n) || 3)
    const cards = collectOfferCards()
    const ranked = cards
      .map((card, i) => {
        const idxRaw = card.getAttribute('data-index')
        const idx = idxRaw != null && idxRaw !== '' ? Number(idxRaw) : i
        return {
          card,
          idx: Number.isFinite(idx) ? idx : i,
          offerId: parseOfferIdFromCard(card)
        }
      })
      .filter((x) => x.offerId)
      .sort((a, b) => a.idx - b.idx)

    const offers = []
    const seen = new Set()
    for (const row of ranked) {
      if (seen.has(row.offerId)) continue
      seen.add(row.offerId)
      const title = parseTitleFromCard(row.card)
      const imageUrl = parseImageFromCard(row.card)
      offers.push({
        offerId: row.offerId,
        title: title || undefined,
        imageUrl: imageUrl || undefined
      })
      if (offers.length >= limit) break
    }
    return offers
  }

  function collectTopOfferIds(n) {
    return collectTopOffers(n).map((o) => o.offerId)
  }

  function extractOfferId() {
    const path = location.pathname || ''
    const m1 = path.match(/\/offer\/(\d+)\.html/i)
    if (m1) return m1[1]
    const m2 = (location.search || '').match(/[?&]offerId=(\d+)/i)
    if (m2) return m2[1]
    const fromInit = readInitData()
    if (fromInit && fromInit.offerId) return String(fromInit.offerId)
    const m3 = path.match(/(\d{8,})/)
    return m3 ? m3[1] : ''
  }

  function safeJsonParse(text) {
    try {
      return JSON.parse(text)
    } catch (_) {
      return null
    }
  }

  /** Extract balanced `{...}` starting at index (handles nested braces in huge context scripts). */
  function extractBalancedObject(text, fromIdx) {
    const start = text.indexOf('{', fromIdx >= 0 ? fromIdx : 0)
    if (start < 0) return null
    let depth = 0
    let inStr = false
    let quote = ''
    let esc = false
    for (let i = start; i < text.length && i - start < 2_500_000; i++) {
      const ch = text[i]
      if (inStr) {
        if (esc) {
          esc = false
          continue
        }
        if (ch === '\\') {
          esc = true
          continue
        }
        if (ch === quote) inStr = false
        continue
      }
      if (ch === '"' || ch === "'") {
        inStr = true
        quote = ch
        continue
      }
      if (ch === '{') depth++
      else if (ch === '}') {
        depth--
        if (depth === 0) return text.slice(start, i + 1)
      }
    }
    return null
  }

  /**
   * Copy page-world globals into DOM dataset (isolated world cannot see page window.*).
   * Must inject via chrome.runtime.getURL — inline script.textContent is blocked by CSP.
   */
  function injectPageBridge() {
    if (document.documentElement.dataset.rgtHarvestInjected === '1') return
    document.documentElement.dataset.rgtHarvestInjected = '1'
    try {
      const script = document.createElement('script')
      script.src = chrome.runtime.getURL('content/page-bridge-1688.js')
      script.async = false
      script.onload = () => {
        try {
          script.remove()
        } catch (_) { /* ignore */ }
      }
      script.onerror = () => {
        document.documentElement.dataset.rgtHarvestInjected = ''
      }
      ;(document.documentElement || document.head).appendChild(script)
    } catch (_) {
      document.documentElement.dataset.rgtHarvestInjected = ''
    }
  }

  function harvestPageGlobalsOnce() {
    if (document.documentElement.dataset.rgtInitHarvested === '1') return
    if (document.documentElement.getAttribute('data-rgt-init-ok') === '1') {
      document.documentElement.dataset.rgtInitHarvested = '1'
      return
    }
    injectPageBridge()
  }

  /** Wait briefly for MAIN-world bridge to write data-rgt-init (async load). */
  function waitForPageGlobals(timeoutMs) {
    harvestPageGlobalsOnce()
    if (document.documentElement.getAttribute('data-rgt-init-ok') === '1') {
      document.documentElement.dataset.rgtInitHarvested = '1'
      return Promise.resolve(true)
    }
    const ms = Math.max(100, Number(timeoutMs) || 600)
    return new Promise((resolve) => {
      let settled = false
      const finish = (ok) => {
        if (settled) return
        settled = true
        window.removeEventListener('message', onMsg)
        if (ok) document.documentElement.dataset.rgtInitHarvested = '1'
        resolve(ok)
      }
      const onMsg = (e) => {
        if (e.source !== window) return
        if (!e.data || e.data.type !== 'RGT_1688_INIT_DONE') return
        finish(document.documentElement.getAttribute('data-rgt-init-ok') === '1')
      }
      window.addEventListener('message', onMsg)
      injectPageBridge()
      setTimeout(() => {
        finish(document.documentElement.getAttribute('data-rgt-init-ok') === '1')
      }, ms)
    })
  }

  function fieldsOf(comp) {
    if (!comp) return null
    return comp.fields || null
  }

  function firstNonEmpty(...vals) {
    for (const v of vals) {
      if (v == null || v === '') continue
      if (typeof v === 'string' && !v.trim()) continue
      return v
    }
    return null
  }

  function pickNumber(...vals) {
    for (const v of vals) {
      if (v == null || v === '') continue
      const m = String(v).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/)
      if (!m) continue
      const n = Number(m[0])
      if (Number.isFinite(n)) return n
    }
    return null
  }

  function imageCanonicalKey(url) {
    if (!url) return ''
    let u = String(url).trim()
    const q = u.indexOf('?')
    if (q >= 0) u = u.slice(0, q)
    const h = u.indexOf('#')
    if (h >= 0) u = u.slice(0, h)
    u = u.replace(/\.\d+x\d+\./gi, '.')
    return u.toLowerCase()
  }

  function normalizeImageUrl(url) {
    if (!url) return ''
    let u = String(url).trim()
    if (u.startsWith('//')) u = `https:${u}`
    // CSS background-image: url("...")
    const bg = u.match(/url\(["']?([^"')]+)["']?\)/i)
    if (bg) u = bg[1].trim()
    if (!/^https?:\/\//i.test(u)) return ''
    if (/alicdn\.com|cbu01\.|img\.alicdn/i.test(u)) {
      u = u.replace(/_\d+x\d+\./i, '.')
      u = u.replace(/_b\.(jpe?g|png|webp)/i, '.$1')
      u = u.replace(/\.search\.(jpe?g|png|webp)/i, '.$1')
      u = u.replace(/\.summ\.(jpe?g|png|webp)/i, '.$1')
    }
    return u
  }

  function pushImage(list, seen, raw) {
    const u = normalizeImageUrl(raw)
    if (!u) return
    const key = imageCanonicalKey(u)
    if (!key || seen.has(key)) return
    if (!/alicdn|cbu01|img\.|taobao|1688/i.test(u)) return
    seen.add(key)
    list.push(u)
  }

  function parsePriceRange(display) {
    const s = String(display || '')
    const nums = s.match(/\d+(?:\.\d+)?/g)
    if (!nums || !nums.length) return { min: null, max: null, display: s || '' }
    const vals = nums.map(Number).filter(Number.isFinite)
    if (!vals.length) return { min: null, max: null, display: s || '' }
    return {
      min: Math.min(...vals),
      max: Math.max(...vals),
      display: s.includes('-') ? s : vals.length > 1 ? `${vals[0]}-${vals[vals.length - 1]}` : String(vals[0])
    }
  }

  /**
   * Whitelist extract from window.context / __INIT_DATA (Ultron + legacy).
   * Paths: result.data components → global.globalData.model → Root.dataJson
   */
  function extract1688Detail(raw) {
    if (!raw || typeof raw !== 'object') return null

    const result = raw.result || raw
    const data = (result && result.data) || raw.data || {}
    const gModel =
      (result && result.global && result.global.globalData && result.global.globalData.model) ||
      (raw.global && raw.global.globalData && raw.global.globalData.model) ||
      {}
    const rootJson =
      (fieldsOf(data.Root) && fieldsOf(data.Root).dataJson) ||
      (data.Root && data.Root.dataJson) ||
      {}
    const tempModel = rootJson.tempModel || {}
    const offerBase = rootJson.offerBaseInfo || {}
    const skuModel = rootJson.skuModel || {}
    const offerDetail = gModel.offerDetail || {}
    const tradeModel = gModel.tradeModel || {}
    const sellerModel = gModel.sellerModel || {}
    const detailDesc = gModel.detailDescription || {}
    const detailBiz = gModel.detailBusiness || {}

    const titleF = fieldsOf(data.productTitle) || {}
    const galleryF = fieldsOf(data.gallery) || {}
    const mainPriceF = fieldsOf(data.mainPrice) || {}
    const attrsF = fieldsOf(data.productAttributes) || {}
    const packF = fieldsOf(data.productPackInfo) || {}
    const shipF = fieldsOf(data.shippingServices) || {}
    const servicesF = fieldsOf(data.mainServices) || {}

    const offerId = firstNonEmpty(
      galleryF.offerId,
      offerBase.offerId,
      tempModel.offerId,
      offerDetail.offerId,
      tradeModel.offerId,
      raw.offerId,
      gModel.offerId
    )
    if (!offerId) return null

    const title = String(
      firstNonEmpty(
        titleF.title,
        tempModel.offerTitle,
        offerDetail.subject,
        galleryF.subject,
        raw.subject,
        raw.title
      ) || ''
    ).trim()

    const priceDisplay = String(
      firstNonEmpty(
        tradeModel.priceDisplay,
        skuModel.skuPriceScale,
        skuModel.skuPriceScaleOriginal,
        mainPriceF.finalPriceModel &&
          mainPriceF.finalPriceModel.tradeWithoutPromotion &&
          mainPriceF.finalPriceModel.tradeWithoutPromotion.offerPriceDisplay,
        ''
      ) || ''
    )
    const range = parsePriceRange(priceDisplay)
    const priceMin = pickNumber(
      tradeModel.minPrice,
      range.min,
      mainPriceF.finalPriceModel &&
        mainPriceF.finalPriceModel.tradeWithoutPromotion &&
        mainPriceF.finalPriceModel.tradeWithoutPromotion.offerMinPrice
    )
    const priceMax = pickNumber(
      tradeModel.maxPrice,
      range.max,
      mainPriceF.finalPriceModel &&
        mainPriceF.finalPriceModel.tradeWithoutPromotion &&
        mainPriceF.finalPriceModel.tradeWithoutPromotion.offerMaxPrice
    )

    const images = []
    const seenImg = new Set()
    ;[galleryF.mainImage, galleryF.offerImgList].forEach((arr) => {
      if (Array.isArray(arr)) arr.forEach((u) => pushImage(images, seenImg, u))
    })
    ;(offerDetail.mainImageList || offerDetail.imageList || []).forEach((it) => {
      pushImage(images, seenImg, (it && (it.fullPathImageURI || it.imageURI)) || it)
    })
    ;(rootJson.images || []).forEach((it) => {
      pushImage(images, seenImg, (it && (it.fullPathImageURI || it.imageURI)) || it)
    })

    const skuPropImage = {}
    const skuPropsRaw = skuModel.skuProps || offerDetail.skuProps || []
    const skuProps = (Array.isArray(skuPropsRaw) ? skuPropsRaw : []).map((p) => {
      const values = (p.value || p.values || []).map((v) => {
        const name = v.name || v.value || String(v)
        const imageUrl = normalizeImageUrl(v.imageUrl || v.imgUrl || '')
        if (name && imageUrl) skuPropImage[String(name)] = imageUrl
        return { name: String(name), imageUrl: imageUrl || undefined }
      })
      return { prop: p.prop || p.name || '', values }
    })

    function upsertSkuRow(map, raw, fallbackName) {
      if (!raw || typeof raw !== 'object') return
      const name = String(raw.specAttrs || fallbackName || '').trim()
      const skuId = raw.skuId != null ? String(raw.skuId) : ''
      const key = skuId || name
      if (!key) return
      const listPrice = pickNumber(raw.price)
      const sale = pickNumber(raw.discountPrice, raw.price)
      const prev = map.get(key) || {}
      const mergedName = name || prev.name || ''
      map.set(key, {
        skuId: skuId || prev.skuId || '',
        specId: raw.specId || prev.specId || '',
        name: mergedName,
        price: listPrice != null ? listPrice : prev.price != null ? prev.price : null,
        salePrice: sale != null ? sale : prev.salePrice != null ? prev.salePrice : listPrice != null ? listPrice : null,
        currency: 'CNY',
        canBookCount:
          pickNumber(raw.canBookCount) != null
            ? pickNumber(raw.canBookCount)
            : prev.canBookCount != null
              ? prev.canBookCount
              : null,
        imageUrl:
          skuPropImage[name] ||
          skuPropImage[raw.specAttrs] ||
          skuPropImage[mergedName] ||
          prev.imageUrl ||
          undefined
      })
    }

    const skuByKey = new Map()
    const skuInfoMap = skuModel.skuInfoMap || skuModel.skuInfoMapOriginal || {}
    Object.keys(skuInfoMap).forEach((name) => upsertSkuRow(skuByKey, skuInfoMap[name], name))
    ;(Array.isArray(tradeModel.skuMap) ? tradeModel.skuMap : []).forEach((s) => upsertSkuRow(skuByKey, s, s && s.specAttrs))
    const skus = Array.from(skuByKey.values())

    const tierPrices = []
    const tierSeen = new Set()
    function pushTier(beginAmount, price) {
      const ba = pickNumber(beginAmount)
      const p = pickNumber(price)
      if (p == null) return
      const key = `${ba == null ? '' : ba}@${p}`
      if (tierSeen.has(key)) return
      tierSeen.add(key)
      tierPrices.push({ beginAmount: ba != null ? ba : undefined, price: p })
    }
    const rangePrices =
      (skuModel.skuParam && skuModel.skuParam.skuRangePrices) ||
      skuModel.skuRangePrices ||
      (rootJson.orderParamModel &&
        rootJson.orderParamModel.orderParam &&
        rootJson.orderParamModel.orderParam.skuParam &&
        rootJson.orderParamModel.orderParam.skuParam.skuRangePrices) ||
      []
    ;(Array.isArray(rangePrices) ? rangePrices : []).forEach((t) => pushTier(t.beginAmount, t.price))
    const currentPrices =
      (mainPriceF.priceModel && mainPriceF.priceModel.currentPrices) ||
      (mainPriceF.originalPricesWithoutPromotion) ||
      []
    ;(Array.isArray(currentPrices) ? currentPrices : []).forEach((t) => pushTier(t.beginAmount, t.price))

    const attributes = []
    const attrRows = attrsF.data || offerDetail.featureAttributes || []
    ;(Array.isArray(attrRows) ? attrRows : []).forEach((a) => {
      const name = a.name || a.fname || ''
      const value = a.value || (Array.isArray(a.values) ? a.values.join(',') : '')
      if (name) attributes.push({ name: String(name), value: String(value || '') })
    })

    const packScaleList =
      (packF.pieceWeightScale && packF.pieceWeightScale.pieceWeightScaleInfo) ||
      (detailDesc.pieceWeightScale && detailDesc.pieceWeightScale.pieceWeightScaleInfo) ||
      []
    const packInfo = (Array.isArray(packScaleList) && packScaleList[0]) || {}
    const pieceWeightsFromCtx = (Array.isArray(packScaleList) ? packScaleList : [])
      .map((row) => {
        const name = String(row.name || row.skuName || row.specAttrs || '').trim()
        const w = pickNumber(row.weight)
        if (!name || w == null) return null
        return { name, weightG: w }
      })
      .filter(Boolean)
    const weightG = pickNumber(
      packInfo.weight,
      pieceWeightsFromCtx.length ? Math.min(...pieceWeightsFromCtx.map((p) => p.weightG)) : null,
      shipF.unitWeight && Number(shipF.unitWeight) * 1000
    )
    const unitWeightKg = pickNumber(packF.unitWeight, shipF.unitWeight, weightG != null ? weightG / 1000 : null)

    const companyName = String(
      firstNonEmpty(
        titleF.shopInfo && titleF.shopInfo.companyName,
        titleF.shopInfo && titleF.shopInfo.authCompanyName,
        sellerModel.companyName,
        tempModel.companyName,
        ''
      ) || ''
    )
    const sellerLoginId = String(
      firstNonEmpty(sellerModel.loginId, tempModel.sellerLoginId, offerBase.sellerLoginId, '') || ''
    )
    const shop = {
      companyName: companyName || undefined,
      sellerLoginId: sellerLoginId || undefined,
      sellerUserId: firstNonEmpty(sellerModel.userId, tempModel.sellerUserId, offerBase.sellerUserId) || undefined,
      memberId: firstNonEmpty(sellerModel.memberId, tempModel.sellerMemberId, offerBase.sellerMemberId) || undefined,
      winportUrl: firstNonEmpty(
        sellerModel.winportUrl,
        sellerModel.sellerWinportUrlMap && sellerModel.sellerWinportUrlMap.defaultUrl,
        offerBase.sellerWinportUrl,
        tempModel.winportUrl
      ) || undefined,
      serviceScore: (titleF.shopInfo && titleF.shopInfo.sellerSlrServiceScore) || undefined,
      repeatRate: (titleF.shopInfo && titleF.shopInfo.byrRepeatRate3m) || undefined
    }

    const freightInfo = shipF.freightInfo || detailDesc.freightInfo || {}
    const limitModel =
      shipF.deliveryLimitTimeModel ||
      (detailBiz && detailBiz.deliveryLimitTimeModel) ||
      {}
    const deliveryPromise = String(
      firstNonEmpty(limitModel.expectTimeDesc, shipF.deliveryLimitText, freightInfo.logisticsText, '') || ''
    ).trim()
    const freightNum = pickNumber(shipF.totalCost, freightInfo.totalCost, shipF.postFeeValue)
    const shipFromCtx = firstNonEmpty(shipF.location, freightInfo.location, shipF.fromLocation)
    const shipToCtx = firstNonEmpty(shipF.toLocation, shipF.receiveLocation, freightInfo.toLocation)
    const logistics = {
      freight: freightNum != null ? freightNum : undefined,
      freightText: freightNum != null ? `运费¥${freightNum}起` : undefined,
      location: shipFromCtx || undefined,
      shipFrom: shipFromCtx || undefined,
      shipTo: shipToCtx || undefined,
      deliveryText: firstNonEmpty(shipF.deliveryLimitText, freightInfo.logisticsText, shipF.text) || undefined,
      deliveryPromise: deliveryPromise || undefined,
      freeDeliverFee: !!(shipF.freeDeliverFee || freightInfo.freeDeliverFee),
      postFree: !!shipF.postFree
    }

    const mixModel = rootJson.mixModel || tradeModel.mixModel || {}
    const beginAmount = pickNumber(tradeModel.beginAmount, rootJson.orderParamModel && rootJson.orderParamModel.orderParam && rootJson.orderParamModel.orderParam.beginNum, 1)
    const unit = String(firstNonEmpty(shipF.unit, tradeModel.unit, tempModel.offerUnit, '件') || '件')
    const beginAmountText =
      beginAmount != null ? `${beginAmount}${unit || '件'}起批` : undefined
    const saleCount = pickNumber(tradeModel.saleCount, tempModel.saledCount)
    const saleNumText = String(firstNonEmpty(titleF.saleNum, detailDesc.dataDesc && detailDesc.dataDesc.payOrder30DayStr, '') || '')

    const services = []
    const guaranteeList = servicesF.guaranteeList || shipF.protectionInfos || detailBiz.buyerProtectionModel || []
    ;(Array.isArray(guaranteeList) ? guaranteeList : []).forEach((g) => {
      const name = g.serviceName || g.name
      if (name && !services.includes(name)) services.push(String(name))
    })

    const leafName = offerDetail.leafCategoryName || ''
    const leafId = firstNonEmpty(offerDetail.leafCategoryId, tempModel.postCategoryId)
    const topId = firstNonEmpty(offerDetail.topCategoryId, tempModel.topCategoryId)
    const detailUrl = firstNonEmpty(
      fieldsOf(data.description) && fieldsOf(data.description).detailUrl,
      offerDetail.detailUrl
    )

    const skuSalePrices = skus.map((s) => s.salePrice).filter((n) => n != null && Number.isFinite(n))
    const skuListPrices = skus.map((s) => s.price).filter((n) => n != null && Number.isFinite(n))
    let resolvedMin = priceMin
    let resolvedMax = priceMax
    const allSkuPrices = skuSalePrices.concat(skuListPrices)
    if (allSkuPrices.length) {
      const skuMin = Math.min(...skuSalePrices.length ? skuSalePrices : allSkuPrices)
      const skuMax = Math.max(...skuSalePrices.length ? skuSalePrices : allSkuPrices)
      if (resolvedMin == null || skuMin < resolvedMin) resolvedMin = skuMin
      if (resolvedMax == null || skuMax > resolvedMax) resolvedMax = skuMax
    }
    const display =
      range.display ||
      (resolvedMin != null && resolvedMax != null && resolvedMin !== resolvedMax
        ? `${resolvedMin}-${resolvedMax}`
        : resolvedMin != null
          ? String(resolvedMin)
          : '')
    const flatPrice = skuSalePrices.length ? Math.min(...skuSalePrices) : resolvedMin
    const shopLabel = companyName || sellerLoginId
    const copyParts = []
    if (shopLabel) copyParts.push(`店铺:${shopLabel}`)
    if (saleNumText || saleCount != null) copyParts.push(`已售:${saleNumText || saleCount}`)
    if (display) copyParts.push(`价格:${display}`)
    if (beginAmountText) copyParts.push(beginAmountText)
    if (deliveryPromise) copyParts.push(`送达:${deliveryPromise}`)
    if (logistics.shipFrom || logistics.shipTo) {
      copyParts.push(
        logistics.shipFrom && logistics.shipTo
          ? `${logistics.shipFrom}→${logistics.shipTo}`
          : `发货:${logistics.shipFrom || logistics.shipTo}`
      )
    }
    if (logistics.freightText) copyParts.push(logistics.freightText)
    if (skus.length) copyParts.push(`SKU:${skus.length}条`)

    return {
      offerId: String(offerId),
      title,
      price: flatPrice,
      priceMin: resolvedMin,
      priceMax: resolvedMax,
      priceDisplay: display,
      currency: 'CNY',
      weight: weightG != null ? weightG : unitWeightKg != null ? unitWeightKg * 1000 : null,
      weightUnit: weightG != null || unitWeightKg != null ? 'g' : null,
      images: images.slice(0, 20),
      categoryPath: leafName ? [String(leafName)] : [],
      shopName: shopLabel,
      copywriting: copyParts.join(' · ') || undefined,
      attrs: {
        offer: {
          unit,
          beginAmount,
          beginAmountText: beginAmountText || undefined,
          saleCount: saleCount != null ? saleCount : undefined,
          saleNumText: saleNumText || undefined,
          priceMin: resolvedMin != null ? resolvedMin : undefined,
          priceMax: resolvedMax != null ? resolvedMax : undefined,
          priceDisplay: display || undefined,
          deliveryPromise: deliveryPromise || undefined,
          tierPrices: tierPrices.length ? tierPrices : undefined,
          mix: {
            supportMix: !!(mixModel.supportMix || mixModel.isSupportMix),
            mixNumber: pickNumber(mixModel.mixNumber, mixModel.mixNum),
            mixAmount: pickNumber(mixModel.mixAmount)
          }
        },
        shop,
        pack: {
          unitWeightKg: unitWeightKg != null ? unitWeightKg : undefined,
          weightG: weightG != null ? weightG : undefined,
          length: pickNumber(packInfo.length),
          width: pickNumber(packInfo.width),
          height: pickNumber(packInfo.height),
          volume: pickNumber(packInfo.volume),
          pieceWeights: pieceWeightsFromCtx.length ? pieceWeightsFromCtx : undefined
        },
        logistics,
        attributes,
        skuProps,
        skus,
        services,
        categoryIds: {
          leafId: leafId != null ? leafId : undefined,
          topId: topId != null ? topId : undefined
        },
        detailUrl: detailUrl || undefined
      }
    }
  }

  function tryParseContextFromScripts() {
    const scripts = qsa('script')
    for (const s of scripts) {
      const t = s.textContent || ''
      if (!t || t.length < 80) continue

      // window.context = (function(...){...})(path, {result:...})  — payload is 2nd arg
      if (/window\.context\s*=/.test(t)) {
        const argMark = t.search(/contextPath\s*,\s*\{/)
        if (argMark >= 0) {
          const brace = t.indexOf('{', argMark)
          const slice = extractBalancedObject(t, brace)
          if (slice) {
            const obj = safeJsonParse(slice)
            if (obj && (obj.result || obj.data || obj.global)) return obj
          }
        }
        // Fallback: locate "result":{"data" and walk back to opening brace
        const resultHit = t.indexOf('"result"')
        if (resultHit > 0) {
          let i = resultHit
          while (i > 0 && t[i] !== '{') i--
          const slice = extractBalancedObject(t, i)
          if (slice) {
            const obj = safeJsonParse(slice)
            if (obj && (obj.result || obj.data || obj.global)) return obj
          }
        }
      }

      if (/window\.__INIT_DATA/.test(t)) {
        const marker = t.search(/window\.__INIT_DATA\s*=\s*\{/)
        const slice = extractBalancedObject(t, marker >= 0 ? marker : t.indexOf('{'))
        if (slice) {
          const obj = safeJsonParse(slice)
          if (obj) return obj
        }
      }

      if (/skuInfoMap|skuPriceScale/i.test(t) && /"result"\s*:/.test(t)) {
        const resultHit = t.indexOf('"result"')
        let i = resultHit
        while (i > 0 && t[i] !== '{') i--
        const slice = extractBalancedObject(t, i)
        if (slice) {
          const obj = safeJsonParse(slice)
          if (obj && (obj.result || obj.offerId || obj.data || obj.global)) return obj
        }
      }
    }
    return null
  }

  function enrichShopFromDom(shop) {
    const out = Object.assign({}, shop || {})
    const star = textOf(qs('.shop-star-text'))
    if (star) out.shopStar = star
    qsa('.shop-data .shop-data-item, .shop-data-item').forEach((el) => {
      const label = textOf(qs('.shop-data-item-label', el))
      let value = textOf(qs('.shop-data-item-value', el))
      if (!label || !value) return
      value = value.replace(/\s+/g, '')
      if (/品质达标/.test(label)) out.qualityRate = value
      else if (/综合履约/.test(label)) out.fulfillRate = value
      else if (/回头率/.test(label)) out.repeatRate = value
      else if (/服务分/.test(label)) out.serviceScore = value
      else if (/好评率/.test(label)) out.goodRate = value
    })
    if (!out.companyName) {
      const shopH1 = textOf(qs('.shop-company-name h1'))
      if (shopH1) out.companyName = shopH1
    }
    return out
  }

  /** DOM: 已售 100+ 件 */
  function enrichSaleFromDom(offer) {
    const out = Object.assign({}, offer || {})
    let saleText = ''
    const candidates = qsa(
      '[class*="sale"], [class*="Sale"], .od-title, #productTitle, [data-module="od_title"]'
    )
    for (const el of candidates) {
      const t = textOf(el)
      if (!t || !/已售/.test(t)) continue
      const m = t.match(/已售\s*([\d.]+[+万]?)\s*件?/)
      if (m) {
        saleText = `已售${m[1]}件`
        break
      }
      const m2 = t.match(/已售\s*([^\s·]+)/)
      if (m2) {
        saleText = /件/.test(m2[0]) ? m2[0].replace(/\s+/g, '') : `已售${m2[1]}件`
        break
      }
    }
    if (!saleText) {
      const bodyHit = ((document.body && document.body.innerText) || '').slice(0, 8000)
      const m3 = bodyHit.match(/已售\s*([\d.]+[+万]?)\s*件/)
      if (m3) saleText = `已售${m3[1]}件`
    }
    if (saleText) {
      out.saleNumText = saleText
      const n = pickNumber(saleText)
      if (n != null && out.saleCount == null) out.saleCount = n
    }
    return out
  }

  function enrichDeliveryFromDom(promise) {
    if (promise) return promise
    const nodes = qsa(
      '.module-od-shipping-services .wbr, .shippingServices .wbr, .delivery-limit .wbr, .shippingServices span, [class*="delivery"] span, .wbr'
    )
    for (const el of nodes) {
      const t = textOf(el)
      if (t && /承诺.*送达|晚到必赔|预计.*达|现在付款/.test(t)) return t
    }
    return ''
  }

  /** DOM: 1件起批 / 60天老客价（.old-customer-tag 外包 tooltip，真正文案在更上层 <p>） */
  function enrichOfferTradeFromDom(offer) {
    const out = Object.assign({}, offer || {})
    const tagEl = qs('.old-customer-tag')
    const oldTag = textOf(tagEl)
    if (oldTag) out.oldCustomerTag = oldTag

    let beginText = ''
    // Walk up from tag: tooltip → <p>1件起批…</p> → .price-component
    if (tagEl) {
      let node = tagEl
      for (let i = 0; i < 8 && node; i++) {
        const t = textOf(node)
        const m = t && t.match(/(\d+)\s*件起批/)
        if (m) {
          beginText = `${m[1]}件起批`
          break
        }
        node = node.parentElement
      }
      if (!beginText) {
        const p = tagEl.closest('p') || tagEl.closest('.price-component')
        const tp = textOf(p)
        const mp = tp && tp.match(/(\d+)\s*件起批/)
        if (mp) beginText = `${mp[1]}件起批`
      }
    }
    if (!beginText) {
      const priceBlocks = qsa(
        '.price-component, .activity-price-component, .price-comp, .mainPrice, [class*="mainPrice"], .od-price, .price-box, .module-od-price, .od-pc-offer-price-container'
      )
      for (const block of priceBlocks) {
        const t = textOf(block)
        const m = t && t.match(/(\d+)\s*件起批/)
        if (m) {
          beginText = `${m[1]}件起批`
          break
        }
      }
    }
    if (!beginText) {
      const bodyHit = (document.body && document.body.innerText) || ''
      const m2 = bodyHit.match(/(\d+)\s*件起批/)
      if (m2) beginText = `${m2[1]}件起批`
    }
    if (beginText) {
      out.beginAmountText = beginText
      const n = pickNumber(beginText)
      if (n != null) out.beginAmount = n
    } else if (out.beginAmount != null && !out.beginAmountText) {
      out.beginAmountText = `${out.beginAmount}${out.unit || '件'}起批`
    }
    return out
  }

  /** DOM: 发货地 / 送至 / 运费¥N起 */
  function enrichLogisticsFromDom(logistics) {
    const out = Object.assign({}, logistics || {})
    const root =
      qs('.module-od-shipping-services') ||
      qs('.shippingServices') ||
      qs('[class*="shipping-services"]')
    if (root) {
      const from = textOf(qs('.location', root))
      const to = textOf(qs('.recieve-address, .receive-address, a.recieve-address', root))
      if (from) {
        out.shipFrom = from
        out.location = out.location || from
      }
      if (to) out.shipTo = to.replace(/\s+/g, '')

      const full = textOf(root)
      const freightMatch = full && full.match(/运费\s*¥?\s*([\d.]+)\s*起?/)
      if (freightMatch) {
        const n = Number(freightMatch[1])
        if (Number.isFinite(n)) {
          out.freight = n
          out.freightText = `运费¥${n}起`
        }
      } else if (out.freight != null && !out.freightText) {
        out.freightText = `运费¥${out.freight}起`
      }
    }
    return out
  }

  /** DOM: 代发分析 .od-consign-footer */
  function enrichConsignFromDom(existing) {
    const root = qs('.od-consign-footer')
    if (!root) return existing || undefined
    const titles = qsa('.item-title', root)
    const values = qsa('.item-value', root)
    const rows = []
    const n = Math.min(titles.length, values.length)
    for (let i = 0; i < n; i++) {
      const name = textOf(titles[i])
      const value = textOf(values[i])
      if (!name || !value) continue
      rows.push({ name, value })
    }
    if (!rows.length) return existing || undefined
    const out = Object.assign({}, existing || {}, { rows })
    const LABEL_KEY = [
      [/代发热度/, 'heat'],
      [/近30天代发/, 'dropship30d'],
      [/近7天代发/, 'dropship7d'],
      [/48h揽收/, 'collect48h'],
      [/24h揽收/, 'collect24h'],
      [/铺货分销/, 'distributors'],
      [/品质达标/, 'qualityRate'],
      [/留货率/, 'retainRate'],
      [/发布时间/, 'publishTime']
    ]
    rows.forEach((r) => {
      for (const [re, key] of LABEL_KEY) {
        if (re.test(r.name)) {
          out[key] = r.value
          break
        }
      }
    })
    return out
  }

  /** DOM: 包装件重尺 → pack.pieceWeights */
  function enrichPackWeightsFromDom(pack) {
    const out = Object.assign({}, pack || {})
    const root =
      qs('.module-od-product-pack-info') ||
      qs('.offer-pack-info-list') ||
      qs('[class*="product-pack-info"]')
    if (!root) return out
    const pieceWeights = []
    qsa('table tbody tr', root).forEach((tr) => {
      const cells = qsa('td', tr)
      if (cells.length < 2) return
      const name = textOf(cells[0])
      const weightG = pickNumber(textOf(cells[1]))
      if (!name || weightG == null) return
      pieceWeights.push({ name, weightG })
    })
    if (pieceWeights.length) {
      out.pieceWeights = pieceWeights
      const minW = Math.min(...pieceWeights.map((p) => p.weightG).filter((n) => n != null))
      if (Number.isFinite(minW)) {
        out.weightG = out.weightG != null ? out.weightG : minW
      }
    }
    return out
  }

  /** DOM: 商品属性表 → 合并 attributes */
  function enrichAttributesFromDom(existing) {
    const list = Array.isArray(existing) ? existing.slice() : []
    const seen = new Set(list.map((a) => String(a.name || '').trim()).filter(Boolean))
    const root =
      qs('.module-od-product-attributes') ||
      qs('.attr-descriptions') ||
      qs('[class*="product-attributes"]')
    if (!root) return list
    qsa('.ant-descriptions-item-label, th.ant-descriptions-item-label', root).forEach((labelEl) => {
      const name = textOf(labelEl)
      if (!name || seen.has(name)) return
      let valueEl = labelEl.nextElementSibling
      if (!valueEl || !/ant-descriptions-item-content|td/i.test(valueEl.className || valueEl.tagName)) {
        const row = labelEl.closest('tr')
        if (row) {
          const cells = qsa('th, td', row)
          const idx = cells.indexOf(labelEl)
          if (idx >= 0 && cells[idx + 1]) valueEl = cells[idx + 1]
        }
      }
      const value = textOf(valueEl) || textOf(qs('.field-value', valueEl || labelEl.parentElement))
      if (!value) return
      seen.add(name)
      list.push({ name, value })
    })
    // Fallback: paired th/td in attributes module
    if (!list.length || list.length === (Array.isArray(existing) ? existing.length : 0)) {
      qsa('.module-od-product-attributes tr, .attr-descriptions tr').forEach((tr) => {
        const ths = qsa('th', tr)
        const tds = qsa('td', tr)
        for (let i = 0; i < ths.length; i++) {
          const name = textOf(ths[i])
          const value = textOf(tds[i]) || textOf(qs('.field-value', tds[i]))
          if (!name || !value || seen.has(name)) continue
          seen.add(name)
          list.push({ name, value })
        }
      })
    }
    return list
  }

  let cachedDetail = null
  let cachedDetailHref = ''

  function detailFromHarvestAttr() {
    try {
      const raw = document.documentElement.getAttribute('data-rgt-init')
      if (!raw) return null
      const obj = safeJsonParse(raw)
      if (!obj) return null
      return extract1688Detail(obj)
    } catch (_) {
      return null
    }
  }

  /** Prefer page JSON blobs that 1688 embeds on detail pages. */
  function readInitData() {
    const href = location.href || ''
    if (cachedDetail && cachedDetailHref === href) return cachedDetail

    harvestPageGlobalsOnce()
    const fromAttr = detailFromHarvestAttr()
    if (fromAttr) {
      cachedDetail = fromAttr
      cachedDetailHref = href
      return fromAttr
    }

    const fromScript = tryParseContextFromScripts()
    if (fromScript) {
      const detail = extract1688Detail(fromScript)
      if (detail) {
        cachedDetail = detail
        cachedDetailHref = href
        return detail
      }
    }
    return null
  }

  async function readInitDataAsync() {
    const href = location.href || ''
    if (cachedDetail && cachedDetailHref === href) return cachedDetail
    await waitForPageGlobals(700)
    return readInitData()
  }

  function extractTitle() {
    const init = readInitData()
    if (init && init.title) return init.title
    // Never use .shop-company-name h1 (factory name).
    return (
      textOf(qs('#productTitle h1')) ||
      textOf(qs('[data-module="od_title"] h1')) ||
      textOf(qs('.od-title-component h1')) ||
      textOf(qs('.module-od-title h1')) ||
      textOf(qs('.title-content h1')) ||
      document.title.replace(/\s*[-_|].*$/, '').trim()
    )
  }

  function parsePrice(raw) {
    if (!raw) return { price: null, currency: 'CNY' }
    const m = String(raw).replace(/,/g, '').match(/(\d+(?:\.\d+)?)/)
    const price = m ? Number(m[1]) : null
    return { price: Number.isFinite(price) ? price : null, currency: 'CNY' }
  }

  function extractPrice() {
    const init = readInitData()
    if (init && init.price != null) return { price: init.price, currency: 'CNY' }
    const candidates = [
      '.price-text',
      '[class*="price-text"]',
      '.price-num',
      '[class*="offer-price"]',
      '.mod-detail-price',
      '[class*="Price"]'
    ]
    for (const sel of candidates) {
      const el = qs(sel)
      const t = textOf(el)
      if (t && /\d/.test(t)) return parsePrice(t)
    }
    const meta = qs('meta[property="og:product:price:amount"]') || qs('meta[property="product:price:amount"]')
    if (meta && meta.content) return parsePrice(meta.content)
    return { price: null, currency: 'CNY' }
  }

  function extractImages() {
    const urls = []
    const seen = new Set()
    function add(raw) {
      pushImage(urls, seen, raw)
    }

    const init = readInitData()
    if (init && init.images && init.images.length) {
      init.images.forEach(add)
    }

    qsa('.od-picture-gallery-list .v-image-cover, .od-gallery .v-image-cover').forEach((el) => {
      add(el.style && el.style.backgroundImage)
      add(el.getAttribute('style'))
    })

    const og = qs('meta[property="og:image"]')
    if (og && og.content) add(og.content)

    qsa('img').forEach((img) => {
      add(img.getAttribute('data-src') || img.getAttribute('src') || img.currentSrc)
    })

    return urls.slice(0, 20)
  }

  async function scrape1688One() {
    cachedDetail = null
    cachedDetailHref = ''
    document.documentElement.dataset.rgtInitHarvested = ''
    document.documentElement.dataset.rgtHarvestInjected = ''
    document.documentElement.removeAttribute('data-rgt-init-ok')
    document.documentElement.removeAttribute('data-rgt-init')

    const init = await readInitDataAsync()
    const offerId = (init && init.offerId) || extractOfferId()
    if (!offerId) throw new Error('未识别到 1688 offerId')
    let title = (init && init.title) || extractTitle()
    // Guard: never keep factory name as title
    const shopH1 = textOf(qs('.shop-company-name h1'))
    if (title && shopH1 && title === shopH1) {
      title = textOf(qs('#productTitle h1')) || textOf(qs('[data-module="od_title"] h1')) || title
    }
    const price = init && init.price != null ? init.price : extractPrice().price
    const imageUrls =
      init && init.images && init.images.length ? init.images.slice(0, 20) : extractImages()
    const cleanUrl = `https://detail.1688.com/offer/${offerId}.html`
    const attrs = Object.assign(
      { source: 'browser-extension', availability: 'UNKNOWN' },
      (init && init.attrs) || {}
    )
    attrs.shop = enrichShopFromDom(attrs.shop)
    attrs.offer = enrichSaleFromDom(enrichOfferTradeFromDom(attrs.offer))
    attrs.logistics = enrichLogisticsFromDom(attrs.logistics)
    attrs.consign = enrichConsignFromDom(attrs.consign)
    attrs.pack = enrichPackWeightsFromDom(attrs.pack)
    attrs.attributes = enrichAttributesFromDom(attrs.attributes)
    const deliveryPromise = enrichDeliveryFromDom(
      (attrs.offer && attrs.offer.deliveryPromise) ||
        (attrs.logistics && attrs.logistics.deliveryPromise) ||
        ''
    )
    if (deliveryPromise) {
      attrs.offer = Object.assign({}, attrs.offer || {}, { deliveryPromise })
      attrs.logistics = Object.assign({}, attrs.logistics || {}, { deliveryPromise })
    }
    let copywriting = (init && init.copywriting) || ''
    const extraBits = []
    if (attrs.offer && attrs.offer.saleNumText) extraBits.push(`已售:${attrs.offer.saleNumText.replace(/^已售/, '')}`)
    if (attrs.offer && attrs.offer.beginAmountText) extraBits.push(attrs.offer.beginAmountText)
    if (attrs.offer && attrs.offer.oldCustomerTag) extraBits.push(attrs.offer.oldCustomerTag)
    if (attrs.shop) {
      if (attrs.shop.repeatRate) extraBits.push(`回头率:${attrs.shop.repeatRate}`)
      if (attrs.shop.serviceScore) extraBits.push(`服务分:${attrs.shop.serviceScore}`)
      if (attrs.shop.fulfillRate) extraBits.push(`履约率:${attrs.shop.fulfillRate}`)
      if (attrs.shop.goodRate) extraBits.push(`好评率:${attrs.shop.goodRate}`)
    }
    if (attrs.logistics && (attrs.logistics.shipFrom || attrs.logistics.shipTo)) {
      extraBits.push(
        attrs.logistics.shipFrom && attrs.logistics.shipTo
          ? `${attrs.logistics.shipFrom}→${attrs.logistics.shipTo}`
          : `发货:${attrs.logistics.shipFrom || attrs.logistics.shipTo}`
      )
    }
    if (deliveryPromise) extraBits.push(`送达:${deliveryPromise}`)
    if (attrs.logistics && attrs.logistics.freightText) extraBits.push(attrs.logistics.freightText)
    for (const bit of extraBits) {
      if (!bit) continue
      if (copywriting && copywriting.includes(bit)) continue
      copywriting = copywriting ? `${copywriting} · ${bit}` : bit
    }
    let weight = init && init.weight != null ? init.weight : undefined
    let weightUnit = (init && init.weightUnit) || undefined
    if (
      (weight == null || weight === '') &&
      attrs.pack &&
      attrs.pack.weightG != null
    ) {
      weight = attrs.pack.weightG
      weightUnit = 'g'
    }
    return {
      platform: 'ALIBABA_1688',
      platformProductId: String(offerId),
      sku: String(offerId),
      title: title || `1688-${offerId}`,
      price,
      currency: 'CNY',
      weight,
      weightUnit,
      productUrl: cleanUrl,
      purchaseUrl: cleanUrl,
      imageUrls,
      categoryPath: (init && init.categoryPath) || [],
      source: 'browser-extension',
      availability: 'UNKNOWN',
      copywriting: copywriting || undefined,
      attrs
    }
  }

  function setBtnState(btn, text, cls, disabled) {
    if (!btn) return
    btn.textContent = text
    btn.disabled = !!disabled
    btn.classList.remove('rgt-ok', 'rgt-err')
    if (cls) btn.classList.add(cls)
  }

  function shortErr(msg) {
    const s = String(msg || '失败')
    return s.length > 10 ? `${s.slice(0, 10)}…` : s
  }

  async function runScrape() {
    if (scraping) return
    const btn = document.getElementById(BTN_ID)
    if (!btn) return
    scraping = true
    setBtnState(btn, '抓取中…', null, true)
    try {
      const item = await scrape1688One()
      const ctx = readMatchContextFromUrl()
      if (ctx.jobId != null) item.imageSearchJobId = ctx.jobId
      if (ctx.sourceAsin) item.sourceAsin = ctx.sourceAsin
      if (ctx.sourceRawId != null) item.sourceRawId = ctx.sourceRawId
      const result = await chrome.runtime.sendMessage({ type: 'RGT_INGEST', payload: item })
      if (!result || !result.ok) {
        throw new Error((result && result.error) || '入库失败')
      }
      btn.title = `入库 1 条 · ${item.platformProductId}`
      setBtnState(btn, '抓取成功', 'rgt-ok', true)
      // 详情页抓取成功后进入 1688管理
      chrome.runtime.sendMessage({ type: 'RGT_OPEN_1688_MANAGE' }).catch(() => {})
      setTimeout(() => {
        setBtnState(btn, '抓取数据', null, false)
        scraping = false
      }, 2000)
    } catch (e) {
      const full = e.message || String(e)
      btn.title = full
      setBtnState(btn, shortErr(full), 'rgt-err', false)
      scraping = false
      setTimeout(() => {
        const b = document.getElementById(BTN_ID)
        if (b && !scraping) setBtnState(b, '抓取数据', null, false)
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
    if (!isOfferDetailPage()) return
    if (isEditableTarget(e.target)) return
    e.preventDefault()
    e.stopPropagation()
    runScrape()
  }

  function ensureButton() {
    if (!isOfferDetailPage()) {
      const old = document.getElementById(WRAP_ID)
      if (old) old.remove()
      return
    }
    if (document.getElementById(WRAP_ID)) return

    const wrap = document.createElement('div')
    wrap.id = WRAP_ID

    const row = document.createElement('div')
    row.className = 'rgt-crawl-row'

    const btn = document.createElement('button')
    btn.id = BTN_ID
    btn.type = 'button'
    btn.textContent = '抓取数据'
    btn.title = 'Ctrl+B · 抓取当前 1688 商品到 1688管理'
    btn.style.borderRadius = '999px'
    btn.addEventListener('click', () => runScrape())
    row.appendChild(btn)
    wrap.appendChild(row)

    const hint = document.createElement('div')
    hint.className = 'rgt-hotkey-hint'
    hint.textContent = 'Ctrl+B · 1688'
    wrap.appendChild(hint)

    document.documentElement.appendChild(wrap)
  }

  let topNScraping = false

  function setStatusText(text, color) {
    const chip = document.getElementById(STATUS_ID)
    if (!chip) return
    chip.textContent = text
    if (color) chip.style.color = color
  }

  async function runTopNScrape(opts) {
    const options = opts || {}
    if (topNScraping) return
    if (!isImageSearchResultPage()) return

    const offers = collectTopOffers(3)
    const ids = offers.map((o) => o.offerId)
    if (!ids.length) {
      setStatusText('RGT 图搜结果（暂无商品卡片）', '#5c3030')
      return
    }

    topNScraping = true
    const topBtn = document.getElementById('rgt-1688-top3-btn')
    if (topBtn) {
      topBtn.disabled = true
      topBtn.textContent = '抓取中…'
    }
    setStatusText(`前3条自动抓取中…（${ids.length}）`, '#1b5e9a')

    try {
      const ctx = readMatchContextFromUrl()
      const result = await chrome.runtime.sendMessage({
        type: 'RGT_SCRAPE_1688_OFFERS',
        payload: {
          offerIds: ids,
          offers,
          jobId: ctx.jobId,
          sourceAsin: ctx.sourceAsin,
          sourceRawId: ctx.sourceRawId
        }
      })
      if (!result || !result.ok) {
        throw new Error((result && result.error) || '前3条抓取失败')
      }
      const count = result.count != null ? result.count : 0
      const failed = result.failed != null ? result.failed : 0
      setStatusText(`前3条完成：成功 ${count}` + (failed ? ` / 失败 ${failed}` : ''), '#1b7a3d')
      if (topBtn) {
        topBtn.textContent = `已抓 ${count}`
        topBtn.title = (result.errors || []).join('\n') || `入库 ${count} 条`
        topBtn.disabled = false
      }
    } catch (e) {
      const msg = e.message || String(e)
      setStatusText(`前3条失败：${msg.slice(0, 40)}`, '#a12b2b')
      if (topBtn) {
        topBtn.textContent = '抓取前3条'
        topBtn.disabled = false
        topBtn.title = msg
      }
    } finally {
      topNScraping = false
      if (topBtn && topBtn.disabled) {
        topBtn.disabled = false
        if (topBtn.textContent === '抓取中…') topBtn.textContent = '抓取前3条'
      }
    }
  }

  function tryAutoTopNScrape() {
    if (!isImageSearchResultPage()) return
    if (topNScraping) return
    try {
      if (sessionStorage.getItem(autoScrapeStorageKey()) === '1') return
    } catch (_) { /* ignore */ }
    const ids = collectTopOfferIds(3)
    if (!ids.length) return
    try {
      sessionStorage.setItem(autoScrapeStorageKey(), '1')
    } catch (_) { /* ignore */ }
    runTopNScrape({ fromAuto: true })
  }

  function ensureStatusChip() {
    if (!isImageSearchPage()) {
      const old = document.getElementById(STATUS_ID)
      if (old) old.remove()
      const oldBtn = document.getElementById('rgt-1688-top3-wrap')
      if (oldBtn) oldBtn.remove()
      return
    }
    let chip = document.getElementById(STATUS_ID)
    if (!chip) {
      chip = document.createElement('div')
      chip.id = STATUS_ID
      chip.className = 'rgt-hotkey-hint'
      chip.style.cssText =
        'position:fixed;top:120px;right:24px;z-index:2147483646;padding:8px 12px;border-radius:8px;background:#fff;box-shadow:0 6px 18px rgba(0,0,0,.15);color:#5c3030;font-weight:600;'
      document.documentElement.appendChild(chip)
    }

    let wrap = document.getElementById('rgt-1688-top3-wrap')
    if (!wrap && isImageSearchResultPage()) {
      wrap = document.createElement('div')
      wrap.id = 'rgt-1688-top3-wrap'
      wrap.style.cssText =
        'position:fixed;top:162px;right:24px;z-index:2147483646;display:flex;gap:8px;'
      const btn = document.createElement('button')
      btn.id = 'rgt-1688-top3-btn'
      btn.type = 'button'
      btn.textContent = '抓取前3条'
      btn.title = '串行打开干净详情链，入库前 3 个同款（防风控间隔）'
      btn.style.cssText =
        'padding:8px 12px;border:0;border-radius:8px;background:#1b7a3d;color:#fff;font-weight:600;cursor:pointer;box-shadow:0 6px 18px rgba(0,0,0,.15);'
      btn.addEventListener('click', () => runTopNScrape({ fromAuto: false }))
      wrap.appendChild(btn)
      document.documentElement.appendChild(wrap)
    } else if (wrap && !isImageSearchResultPage()) {
      wrap.remove()
    }

    if (topNScraping) {
      setStatusText('前3条自动抓取中…', '#1b5e9a')
      return
    }
    const hasId = isImageSearchResultPage()
    chip.textContent = hasId ? 'RGT 图搜结果（可自动抓前3）' : 'RGT 图搜页'
    chip.style.color = hasId ? '#1b7a3d' : '#5c3030'
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message) return false
    if (message.type === 'RGT_SCRAPE_PAGE') {
      scrape1688One()
        .then((item) => sendResponse({ ok: true, item }))
        .catch((e) => sendResponse({ ok: false, error: e.message || String(e) }))
      return true
    }
    return false
  })

  // Warm MAIN-world harvest early (CSP-safe external script).
  if (isOfferDetailPage()) injectPageBridge()

  document.addEventListener('keydown', onHotkey, true)
  ensureButton()
  ensureStatusChip()
  tryAutoTopNScrape()

  let last = location.href
  setInterval(() => {
    if (location.href !== last) {
      last = location.href
      cachedDetail = null
      cachedDetailHref = ''
      document.documentElement.dataset.rgtInitHarvested = ''
      document.documentElement.dataset.rgtHarvestInjected = ''
      const wrap = document.getElementById(WRAP_ID)
      if (wrap) wrap.remove()
      ensureButton()
      ensureStatusChip()
      if (isOfferDetailPage()) injectPageBridge()
      tryAutoTopNScrape()
    } else {
      ensureStatusChip()
      tryAutoTopNScrape()
    }
  }, 800)
})()
