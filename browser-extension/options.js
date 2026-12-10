const $ = (id) => document.getElementById(id)
const DEFAULTS = {
  apiBase: 'http://localhost:8080',
  username: '',
  password: ''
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
  const stored = await chrome.storage.local.get(['apiBase', 'token', 'username', 'password', 'rgtDropshipRules'])
  $('apiBase').value = stored.apiBase || DEFAULTS.apiBase
  $('token').value = stored.token || ''
  $('username').value = stored.username || ''
  $('password').value = stored.password || ''
  fillRules(stored.rgtDropshipRules)

  if (stored.token) {
    setMsg('已连接系统账号', true)
  } else if (stored.username && stored.password) {
    setMsg('正在连接系统账号…', true)
    await loginAndSave(true)
  } else {
    setMsg('请填写与 RGT 系统一致的账号密码后点击「重新连接」', false)
  }
}

function setMsg(text, ok) {
  const el = $('msg')
  el.textContent = text
  el.className = ok ? 'ok' : 'err'
}

async function saveOnly() {
  if (!rememberRange()) return
  await chrome.storage.local.set({
    apiBase: $('apiBase').value.trim().replace(/\/$/, ''),
    token: $('token').value.trim(),
    username: $('username').value.trim(),
    password: $('password').value,
    rgtDropshipRules: readRules()
  })
  setMsg('已保存', true)
}

async function loginAndSave(silent) {
  if (!rememberRange()) return
  const apiBase = $('apiBase').value.trim().replace(/\/$/, '') || DEFAULTS.apiBase
  const username = $('username').value.trim()
  const password = $('password').value
  if (!username || !password) {
    setMsg('请填写用户名和密码', false)
    return
  }
  try {
    const resp = await fetch(`${apiBase}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    })
    const body = await resp.json()
    if (!resp.ok || !body.success) {
      throw new Error(body.message || `登录失败 HTTP ${resp.status}`)
    }
    const token = body.data.token
    $('token').value = token
    $('apiBase').value = apiBase
    $('username').value = username
    await chrome.storage.local.set({ apiBase, token, username, password, rgtDropshipRules: readRules() })
    setMsg(silent ? '已自动连接系统账号' : '登录成功，Token 已保存', true)
  } catch (e) {
    setMsg(e.message || String(e), false)
  }
}

$('saveBtn').addEventListener('click', saveOnly)
$('loginBtn').addEventListener('click', () => loginAndSave(false))
load()
