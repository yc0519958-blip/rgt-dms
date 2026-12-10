import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'

const source = readFileSync(new URL('../browser-extension/content/amazon.js', import.meta.url), 'utf8')
const zipHelpers = source.slice(source.indexOf('  const ZIP_INPUT_SELECTOR'), source.indexOf('  async function initializeAmazonSearchPage'))
const verifyHelper = source.slice(source.indexOf('  function deliveryLooksOk'), source.indexOf('  function showZipToast'))
const cfg = { site: 'US', zip: '10001', pos: /usa|\bny\b/i, neg: /hong kong/i }

function harness({ open = true, invalid = false, slow = false, initial = 'Deliver to Hong Kong', variant = 'done', noApply = false, textButtons = false, ignoreApply = false, hidden = false, session = new Map() } = {}) {
  let now = 0
  let stage = open ? 'input' : 'closed'
  let glow = initial
  let applied = false
  let submitAt = 0
  const clicks = []
  const make = (label, action, extra = {}) => ({
    value: label, isConnected: true, getClientRects: () => [1], closest: () => null,
    getAttribute: () => null, matches: () => true,
    click() { clicks.push(label); action?.() }, focus() {}, blur() {}, ...extra
  })
  const input = make('')
  const done = make('Done', () => {
    if (applied && !invalid && !ignoreApply) glow = 'Deliver to New York 10001'
    stage = 'closed'
  })
  const apply = make('Apply', () => {
    submitAt = now
    if (!slow) applied = true
    if (variant === 'continue') stage = 'confirm'
  })
  const wrapper = make('wrapper', () => assert.fail('must click native button'), {
    matches: () => false
  })
  const hiddenApply = make('hidden', () => assert.fail('must skip hidden button'), { getClientRects: () => [] })
  const confirm = make('Continue', () => { glow = 'Deliver to New York 10001'; stage = 'closed' })
  const error = make('Invalid postal code')
  const root = make('Choose your location')
  const trigger = make('Location', () => { stage = 'input' })
  const document = { hidden }
  function qsa(selector, parent) {
    if (!parent) return stage === 'closed' ? [] : [root]
    if (parent === wrapper) return [hiddenApply, apply]
    if (selector.includes('GLUXZipUpdateInput') && selector.includes('glowZipCode')) return stage === 'input' ? [input] : []
    if (selector.includes('GLUXZipError') || selector.includes('a-alert-error')) return applied && invalid ? [error] : []
    if (selector.includes('aria-busy')) return slow && !applied ? [make('spinner')] : []
    if (selector.includes('GLUXZipUpdate') && !noApply && !textButtons) return [wrapper]
    if (selector.includes('GLUXConfirmClose') || selector.includes('glowDoneButton')) return stage === 'input' ? [done] : stage === 'confirm' ? [confirm] : []
    if (selector.startsWith('button,input')) return stage === 'input' ? (noApply ? [done] : [apply, done]) : [confirm]
    return []
  }
  const clock = () => {
    now += 250
    if (slow && clicks.includes('Apply') && now - submitAt >= 5000) applied = true
  }
  const context = {
    sessionStorage: { getItem: key => session.get(key), setItem: (key, value) => session.set(key, value) },
    document, Date: { now: () => now }, qsa, qs: () => trigger,
    getComputedStyle: () => ({ visibility: 'visible' }), textOf: el => el?.value || '',
    clickEl: el => { if (!el) return false; el.click(); return true },
    setInputValue: (el, value) => { el.value = value },
    normalizeZipToken: value => value.replace(/[\s-]/g, '').toLowerCase(),
    readGlowDeliveryText: () => glow, isAmazonCaptchaPage: () => false,
    waitUntil: async (predicate, timeout) => {
      const deadline = now + timeout
      while (now < deadline) {
        if (predicate()) return true
        clock()
      }
      return false
    },
    sleep: async ms => { now += ms },
    marketplaceZipConfig: () => cfg, isSearchPage: () => true, isProductPage: () => false,
    showZipToast: () => {}, zipEnsurePromise: null
  }
  const api = vm.runInNewContext(verifyHelper + zipHelpers +
    '\n({ applyMarketplaceZip, ensureMarketplaceZip, deliveryLooksOk })', context)
  return { api, clicks, input, getGlow: () => glow }
}

test('reuses already open location dialog, clicks real Apply and Done, verifies US zip', async () => {
  const h = harness()
  await h.api.ensureMarketplaceZip()
  assert.deepEqual(h.clicks, ['Apply', 'Done'])
  assert.equal(h.input.value, '10001')
  assert.equal(h.getGlow(), 'Deliver to New York 10001')
})

test('waits for slow Apply response, then confirms', async () => {
  const h = harness({ slow: true })
  await h.api.ensureMarketplaceZip()
  assert.deepEqual(h.clicks, ['Apply', 'Done'])
})

test('opens dialog and handles separate Continue confirmation', async () => {
  const h = harness({ open: false, variant: 'continue' })
  await h.api.ensureMarketplaceZip()
  assert.deepEqual(h.clicks, ['Location', 'Apply', 'Continue'])
})

test('missing Apply must fail visibly instead of silently skipping address', async () => {
  const h = harness({ noApply: true })
  await assert.rejects(h.api.ensureMarketplaceZip(), /Apply 按钮不可用/)
  assert.deepEqual(h.clicks, [])
})

test('US delivery must show the actual target ZIP and no contradictory foreign location', async () => {
  const h = harness({ open: false, initial: 'Deliver to New York 10001' })
  await h.api.ensureMarketplaceZip()
  assert.deepEqual(h.clicks, [])
  assert.equal(h.api.deliveryLooksOk(cfg, 'Deliver to NY 10002'), false)
  assert.equal(h.api.deliveryLooksOk(cfg, 'Deliver to Hong Kong 10001'), false)
  assert.equal(h.api.deliveryLooksOk(cfg, 'Deliver to 100010'), false)
})

test('server rejects an invalid ZIP without confirming', async () => {
  const h = harness({ invalid: true })
  await assert.rejects(h.api.ensureMarketplaceZip(), /Invalid postal code/)
  assert.deepEqual(h.clicks, ['Apply', 'Apply'])
})

test('background tab cannot race the visible tab to change location', async () => {
  const h = harness({ hidden: true })
  await assert.rejects(h.api.ensureMarketplaceZip(), /请切回 Amazon 标签页/)
  assert.deepEqual(h.clicks, [])
})

test('uses visible Apply text when Amazon changes button identifiers', async () => {
  const h = harness({ textButtons: true })
  await h.api.ensureMarketplaceZip()
  assert.deepEqual(h.clicks, ['Apply', 'Done'])
})

test('a closed dialog alone is insufficient when the target ZIP never becomes active', async () => {
  const h = harness({ ignoreApply: true })
  await assert.rejects(h.api.ensureMarketplaceZip(), /页面未确认目标邮编 10001/)
  assert.deepEqual(h.clicks, ['Apply', 'Done', 'Location', 'Apply', 'Done'])
})

test('confirmed ZIP is reused on city-only next page but not another ZIP', async () => {
  const session = new Map()
  await harness({ initial: 'New York 10001', open: false, session }).api.ensureMarketplaceZip()
  const next = harness({ initial: 'Deliver to New York', open: false, session })
  await next.api.ensureMarketplaceZip()
  assert.deepEqual(next.clicks, [])
  const wrong = harness({ initial: 'Deliver to New York 10002', open: false, session })
  await wrong.api.ensureMarketplaceZip()
  assert.deepEqual(wrong.clicks, ['Location', 'Apply', 'Done'])
})
