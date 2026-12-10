import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const source = readFileSync(new URL('../browser-extension/content/amazon.js', import.meta.url), 'utf8')
const scanner = source.slice(source.indexOf('  async function collectCurrentSearchPage'), source.indexOf('  function restoreAmazonBatchContext'))

function scan({ allKnown = false, waitSs = false, rejectLookup = false, slow = false } = {}) {
  let now = 1000
  let scroll = 0
  const parsed = []
  const attempts = new Map()
  const spriteReads = []
  const scanned = []
  const card = id => ({
    getAttribute: () => id, isConnected: true,
    getBoundingClientRect: () => ({ top: 0, bottom: 50 })
  })
  const context = {
    Date: { now: () => now }, sleep: async ms => { now += ms },
    window: { scrollY: 0, innerHeight: 100, scrollTo() { if (!waitSs) assert.fail("fast mode must not scroll") }, scrollBy() { assert.fail("fast mode must not scroll") } },
    document: { scrollingElement: { scrollHeight: 1000 } },
    location: { href: 'https://www.amazon.com/s?k=rack' },
    isAmazonCaptchaPage: () => false, currentSearchPageNumber: () => 1,
    sameAmazonSearchIntent: () => true, shouldWaitSellerSprite: () => waitSs,
    extractSearchKeyword: () => 'rack', marketplaceZipConfig: () => ({ site: 'US' }),
    searchResultNodes: () => waitSs ? [card('A' + scroll), card('A' + scroll)] : Array.from({length: 8}, (_, i) => card('A' + i)),
    pageCanScrollDown: () => scroll < 7, scrollSellerSpriteViewport: () => { scroll++ },
    chunk: ids => ids.length ? [ids] : [],
    extractCardTitle: () => "Product",
    parseSearchCards: (_, cards) => cards.map(c => {
      const id = c.getAttribute()
      parsed.push(id)
      return { platformProductId: id, attrs: {} }
    }),
    parseSellerSpriteCard: c => { const id = c.getAttribute(); spriteReads.push(id); attempts.set(id, (attempts.get(id) || 0) + 1); return { complete: !slow || attempts.get(id) >= 25 } },
    mergeSellerSpriteFields: (_, attrs) => attrs, hasAllSellerSpriteMetrics: a => a?.complete, hasSettledSellerSpriteMetrics: a => a?.complete, SS_SEARCH_TAIL_MS: 15000,
    withSellerSpriteStatus: attrs => attrs,
    chrome: { runtime: { sendMessage: async ({ payload }) => {
      scanned.push(...payload.asins)
      return { ok: !rejectLookup, data: { hitsRecorded: true, existing: payload.asins.filter(id => allKnown || id === 'A3') } }
    } } }
  }
  const run = vm.runInNewContext(scanner + '\ncollectCurrentSearchPage', context)
  return { parsed, scanned, spriteReads, attempts, result: run(null, null, { seen: new Set(['A0']), expectedPage: 1 }) }
}

for (const waitSs of [true, false]) {
  test('scans beyond four screens and skips duplicate product data, SellerSprite=' + waitSs, async () => {
    const { result, parsed, scanned, spriteReads } = scan({ waitSs })
    const page = await result
    assert.equal(page.asins.length, 8)
    assert.equal(page.skipped, 2)
    assert.deepEqual(parsed, ['A1', 'A2', 'A4', 'A5', 'A6', 'A7'])
    assert.deepEqual(spriteReads, waitSs ? parsed : [])
    assert.equal(scanned.length, 7)
  })
}
test('accepts a page of only duplicates', async () => {
  const { result, parsed } = scan({ allKnown: true })
  assert.equal((await result).skipped, 8)
  assert.deepEqual(parsed, [])
})
test('failed lookup does not fall through to scrape', async () => {
  const { result, parsed } = scan({ rejectLookup: true })
  await assert.rejects(result, /本页未完成/)
  assert.deepEqual(parsed, [])
})

test('late cards retain independent waiting budget beyond original page-wide limit', async () => {
  const { result, attempts } = scan({ waitSs: true, slow: true })
  assert.equal((await result).products.length, 6)
  assert.equal(attempts.get('A7'), 25)
})
