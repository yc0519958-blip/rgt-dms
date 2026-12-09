const $ = (id) => document.getElementById(id)
const DEFAULTS = {
  apiBase: 'http://localhost:8080',
  username: 'admin',
  password: 'admin123'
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

function fillRules(rules) {
  const r = Object.assign({}, DROPSHIP_DEFAULTS, rules && typeof rules === 'object' ? rules : {})
  $('minPrice').value = r.minPrice
  $('maxPrice').value = r.maxPrice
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
    minPrice: num('minPrice', DROPSHIP_DEFAULTS.minPrice),
    maxPrice: num('maxPrice', DROPSHIP_DEFAULTS.maxPrice),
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
  $('username').value = stored.username || DEFAULTS.username
  if (stored.password) $('password').value = stored.password
  else $('password').value = DEFAULTS.password
  fillRules(stored.rgtDropshipRules)

  if (stored.token) {
    setMsg('已自动连接系统账号', true)
  } else {
    setMsg('正在自动连接系统账号…', true)
    await loginAndSave(true)
  }
}

function setMsg(text, ok) {
  const el = $('msg')
  el.textContent = text
  el.className = ok ? 'ok' : 'err'
}

async function saveOnly() {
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
  const apiBase = $('apiBase').value.trim().replace(/\/$/, '') || DEFAULTS.apiBase
  const username = $('username').value.trim() || DEFAULTS.username
  const password = $('password').value || DEFAULTS.password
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
