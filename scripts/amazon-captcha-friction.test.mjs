import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const background = readFileSync(new URL('../browser-extension/background.js', import.meta.url), 'utf8')
const amazon = readFileSync(new URL('../browser-extension/content/amazon.js', import.meta.url), 'utf8')
const manifest = JSON.parse(readFileSync(new URL('../browser-extension/manifest.json', import.meta.url), 'utf8'))

function extractConst(name) {
  const match = background.match(new RegExp(`const ${name} = ([^\\n]+)`))
  assert.ok(match, `missing ${name}`)
  return Function(`return (${match[1]})`)()
}

test('batch policy keeps default concurrency low and serial after verify', () => {
  assert.equal(extractConst('AMAZON_BATCH_MAX_TABS'), 3)
  assert.equal(extractConst('AMAZON_BATCH_SERIAL_TABS'), 1)
  assert.ok(extractConst('AMAZON_BATCH_POST_VERIFY_GAP_MS') >= 5000)
  assert.ok(extractConst('AMAZON_BATCH_KEYWORD_GAP_MS') >= 3000)
  assert.match(background, /function amazonBatchMaxOpenTabs/)
  assert.match(background, /function amazonBatchShouldDeferDispatch/)
  assert.match(background, /batch\.forceSerial = true/)
  assert.match(background, /notifyAmazonManualVerification/)
  assert.match(background, /chrome\.notifications\.create/)
})

test('max open tabs respects forceSerial', () => {
  const start = background.indexOf('function amazonBatchMaxOpenTabs')
  const end = background.indexOf('function amazonBatchShouldDeferDispatch')
  const fnSource = background.slice(start, end)
  const maxTabs = extractConst('AMAZON_BATCH_MAX_TABS')
  const serialTabs = extractConst('AMAZON_BATCH_SERIAL_TABS')
  // eslint-disable-next-line no-new-func
  const amazonBatchMaxOpenTabs = new Function(
    'AMAZON_BATCH_MAX_TABS',
    'AMAZON_BATCH_SERIAL_TABS',
    `${fnSource}; return amazonBatchMaxOpenTabs`
  )(maxTabs, serialTabs)
  assert.equal(amazonBatchMaxOpenTabs({ forceSerial: false }), maxTabs)
  assert.equal(amazonBatchMaxOpenTabs({ forceSerial: true }), serialTabs)
  assert.equal(amazonBatchMaxOpenTabs(null), maxTabs)
})

test('defer dispatch uses nextDispatchAt', () => {
  const start = background.indexOf('function amazonBatchShouldDeferDispatch')
  const end = background.indexOf('function notifyAmazonManualVerification')
  const fnSource = background.slice(start, end)
  // eslint-disable-next-line no-new-func
  const amazonBatchShouldDeferDispatch = new Function(`${fnSource}; return amazonBatchShouldDeferDispatch`)()
  assert.equal(amazonBatchShouldDeferDispatch({ nextDispatchAt: Date.now() + 60_000 }, Date.now()), true)
  assert.equal(amazonBatchShouldDeferDispatch({ nextDispatchAt: Date.now() - 1 }, Date.now()), false)
  assert.equal(amazonBatchShouldDeferDispatch({}, Date.now()), false)
})

test('manifest allows notifications and bumps extension version', () => {
  assert.ok(manifest.permissions.includes('notifications'))
  assert.equal(manifest.version, '1.7.31')
})

test('captcha detector covers I-am-human checkbox page without auto-click helpers', () => {
  assert.match(amazon, /check the box to continue/i)
  assert.match(amazon, /i am human/i)
  assert.match(amazon, /RGT_AMAZON_MANUAL_VERIFICATION/)
  assert.doesNotMatch(amazon, /click\(\).*I am human|I am human[\s\S]{0,80}\.click\(/i)
  assert.doesNotMatch(background, /validateCaptcha[\s\S]{0,40}\.click\(/i)
})

test('verification pause parks sibling tabs and resumes from matching search page', () => {
  assert.match(background, /因人机验证串行暂停|forceSerial/)
  assert.match(background, /请先人工完成亚马逊人机验证并回到原搜索页/)
  assert.match(background, /delete batch\.verificationTaskId/)
  assert.match(background, /await resumeAmazonKeywordBatch\(\)/)
})
