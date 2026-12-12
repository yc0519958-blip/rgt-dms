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

let checking=false
async function connection() {
  if(checking) return
  checking=true
  const label=$('connection')
  label.className='err'
  try {
    const stored=await chrome.storage.local.get(['apiBase','deviceKey'])
    if(!stored.deviceKey) {
      label.textContent='等待自动连接 · 请在本浏览器打开并登录 RGT 控制台'
      return
    }
    const response=await fetch((stored.apiBase || DEFAULTS.apiBase)+'/api/auth/me',{
      headers:{Authorization:'Bearer '+stored.deviceKey},redirect:'error',signal:AbortSignal.timeout(5000)
    })
    if(response.status===401) {
      label.textContent='授权已失效 · 请在选品中心的扩展连接页重新授权'
      return
    }
    if(!response.ok) throw Error()
    const body=await response.json()
    label.textContent='● 已自动连接 · '+body.data.username+' · '+chrome.runtime.getManifest().version
    label.className='ok'
  } catch {label.textContent='后端暂时离线 · 启动后自动重连'}
  finally {checking=false}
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

$('saveBtn').addEventListener('click',saveOnly)
$('openBtn').addEventListener('click',async()=>{
  const tabs=await chrome.tabs.query({url:['http://localhost:5173/*','http://127.0.0.1:5173/*']})
  if(tabs.length) {
    await chrome.tabs.update(tabs[0].id,{active:true})
    await chrome.windows.update(tabs[0].windowId,{focused:true})
  } else await chrome.tabs.create({url:'http://127.0.0.1:5173/'})
})
chrome.storage.local.get('rgtDropshipRules').then(s=>fillRules(s.rgtDropshipRules))
connection()
setInterval(connection,5000)
