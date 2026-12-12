const $ = (id) => document.getElementById(id)
const DEFAULTS = {
  apiBase: 'http://localhost:8080'
}
const DROPSHIP_DEFAULTS = {
  minPrice: 8,
  maxPrice: 45,
  minRating: 4.0,
  minReviews: 50,
  maxReviews: 8000,
  minMonthlySales: 30,
  maxSellerCount: 10
}

let priceSettings = {}
let selectedCurrency = 'USD'
const currencySelect = $('priceCurrency')
for (const currency of new Set(amazonMarkets.map(market => market.currency))) {
  currencySelect.add(new Option(currency, currency))
}

function showRange() {
  const range = amazonPriceRange(priceSettings, selectedCurrency)
  $('minPrice').value = range?.min ?? ''
  $('maxPrice').value = range?.max ?? ''
}

function rememberRange() {
  const min = $('minPrice')
  const max = $('maxPrice')
  if (min.value === '' && max.value === '') {
    priceSettings.priceRanges[selectedCurrency] = null
    return true
  }
  if (min.value === '' || max.value === '' || !min.validity.valid || !max.validity.valid || min.valueAsNumber > max.valueAsNumber) {
    setMsg('请填写有效的价格上下限，上限须大于或等于下限。', false)
    return false
  }
  priceSettings.priceRanges[selectedCurrency] = { min: min.valueAsNumber, max: max.valueAsNumber }
  return true
}

currencySelect.addEventListener('change', () => {
  if (!rememberRange()) {
    currencySelect.value = selectedCurrency
    return
  }
  selectedCurrency = currencySelect.value
  showRange()
})

function fillRules(rules) {
  const r = Object.assign({}, DROPSHIP_DEFAULTS, rules && typeof rules === 'object' ? rules : {})
  priceSettings = { ...r, priceRanges: { ...r.priceRanges } }
  showRange()
  $('minRating').value = r.minRating
  $('minReviews').value = r.minReviews
  $('maxReviews').value = r.maxReviews
  $('minMonthlySales').value = r.minMonthlySales
  $('maxSellerCount').value = r.maxSellerCount
}

function readRules() {
  const num = (id, fallback) => {
    const n = Number($(id).value)
    return Number.isFinite(n) ? n : fallback
  }
  return {
    minPrice: priceSettings.minPrice,
    maxPrice: priceSettings.maxPrice,
    priceRanges: priceSettings.priceRanges,
    minRating: num('minRating', DROPSHIP_DEFAULTS.minRating),
    minReviews: num('minReviews', DROPSHIP_DEFAULTS.minReviews),
    maxReviews: num('maxReviews', DROPSHIP_DEFAULTS.maxReviews),
    minMonthlySales: num('minMonthlySales', DROPSHIP_DEFAULTS.minMonthlySales),
    maxSellerCount: num('maxSellerCount', DROPSHIP_DEFAULTS.maxSellerCount)
  }
}

async function load() {
  const stored = await chrome.storage.local.get(['apiBase', 'deviceKey', 'rgtDropshipRules'])
  $('apiBase').value = stored.apiBase || DEFAULTS.apiBase
  fillRules(stored.rgtDropshipRules)
  if (!stored.deviceKey) return setMsg('请先在选品中心生成配对码', false)
  try {
    const response = await fetch(stored.apiBase + '/api/auth/me', {
      headers: { Authorization: 'Bearer ' + stored.deviceKey }, redirect: 'error', signal: AbortSignal.timeout(5000)
    })
    if (!response.ok) return setMsg(response.status === 401 ? '授权已失效，请重新配对' : '服务暂不可用', false)
    $('connection').textContent = '已连接 · ' + (await response.json()).data.username
  } catch { setMsg('暂时离线，启动后端后自动重连', false) }
}

function setMsg(text, ok) {
  const el = $('msg')
  el.textContent = text
  el.className = ok ? 'ok' : 'err'
}

async function saveOnly() {
  if (!rememberRange()) return
  await chrome.storage.local.set({ rgtDropshipRules: readRules() })
  setMsg('已保存筛选条件', true)
}

async function pair() {
  const apiBase = $('apiBase').value.trim().replace(/\/$/, '') || DEFAULTS.apiBase
  if (!['http://localhost:8080','http://127.0.0.1:8080'].includes(apiBase)) return setMsg('请使用本机 8080 后端', false)
  const code = $('code').value.trim()
  if (!code) return setMsg('请填写配对码', false)
  $('loginBtn').disabled = true
  try {
    const resp = await fetch(apiBase + '/api/devices/pair', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({code})
    })
    const body = await resp.json()
    if (!resp.ok || !body.data?.token) throw new Error(body.message || '配对失败')
    await chrome.storage.local.set({apiBase, deviceKey:body.data.token})
    $('code').value=''
    setMsg('配对成功，已开启自动连接',true)
    await load()
  } catch (err) { setMsg(err.message, false) }
  finally { $('loginBtn').disabled=false }
}

$('saveBtn').addEventListener('click', saveOnly)
$('loginBtn').addEventListener('click', pair)
load()
