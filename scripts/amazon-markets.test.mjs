import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const registry = read('browser-extension/amazon-markets.js')
const content = read('browser-extension/content/amazon.js')
const context = vm.createContext({ location: { hostname: 'www.amazon.se' } })
vm.runInContext(registry + content.slice(content.indexOf('  function parsePrice'), content.indexOf('  /** Strip Amazon'))
  + content.slice(content.indexOf('  function parseSsMoney'), content.indexOf('  function ssValueByLabel')), context)

test('every declared marketplace has matching UI, backend and extension routing', () => {
  const script = JSON.parse(read('browser-extension/manifest.json')).content_scripts.find(s => s.js.includes('content/amazon.js'))
  const markets = vm.runInContext('amazonMarkets', context)
  const backend = read('backend/src/main/java/com/rgt/dms/crawl/AmazonMarketplaces.java')
  const frontend = read('frontend/src/views/CrawlView.vue')
  assert.deepEqual(new Set(script.matches), new Set(markets.map(m => '*://*.' + m.domain + '/*')))
  for (const { site, domain } of markets) {
    assert.equal(context.amazonMarketForHost('smile.' + domain).site, site)
    assert.ok(backend.includes('HOSTS.put("' + site + '", "www.' + domain + '")'))
    assert.ok(frontend.includes("code: '" + site + "'") && frontend.includes("host: 'www." + domain + "'"))
  }
  assert.throws(() => context.amazonMarketForHost('amazon.se.example.org'))
})

test('local prices retain the currency associated with the numeric price', () => {
  for (const [input, currency, price] of [['299,90 kr', 'SEK', 299.9], ['US$19.99', 'USD', 19.99], ['JPY 2,980', 'JPY', 2980]]) {
    assert.equal(context.parsePrice(input).currency, currency)
    assert.equal(context.sellerSpriteCurrency(input), currency)
    assert.equal(context.parsePrice(input).price, price)
  }
})

test('unconfigured yen prices bypass price filtering and each currency can be configured independently', () => {
  const rules = { minPrice: 8, maxPrice: 45, priceRanges: {} }
  assert.equal(context.amazonPriceRange(rules, 'JPY'), null)
  rules.priceRanges.JPY = { min: 1000, max: 5000 }
  assert.equal(context.amazonPriceRange(rules, 'JPY').max, 5000)
  assert.equal(context.amazonPriceRange(rules, 'USD').max, 45)
  rules.priceRanges.USD = null
  assert.equal(context.amazonPriceRange(rules, 'USD'), null)
})
