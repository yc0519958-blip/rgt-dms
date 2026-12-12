import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readMarketPlan, mergeMarketKeywords } from '../frontend/src/market/selectionPlan.mjs'
const draft = readFileSync(new URL('../frontend/src/market/us-pilot.json', import.meta.url), 'utf8')
const today = new Date('2026-12-11T00:00:00Z')
const parse = item => readMarketPlan(JSON.stringify({site:'US', directions:[item]}), today)
const direction = JSON.parse(draft).directions[0]

test('US pilot imports six search terms and preserves existing terms and order', () => {
  const rows = readMarketPlan(draft, today)
  assert.equal(rows.length, 2)
  const terms = mergeMarketKeywords('desk tray\nCompression packing cubes for carry on', rows).split('\n')
  assert.equal(terms.length, 7)
  assert.equal(terms[0], 'desk tray')
  assert.equal(terms[1], 'Compression packing cubes for carry on')
  assert(rows.every(row => row.status === '近期线索 · 待核实'))
})
test('old, absent, impossible or future evidence stays a hypothesis', () => {
  for (const patch of [{observedOn:'2026-01-01'}, {observedOn:'2026-11-31'}, {observedOn:'2026-12-12'}, {sourceUrl:''}, {signal:''}]) {
    assert.equal(parse({...direction, ...patch})[0].status, '待验证方向')
  }
})
test('rejects unsafe sources, wrong market, embedded newlines and oversized batches', () => {
  assert.throws(() => parse({...direction, sourceUrl:'javascript:alert(1)'}))
  assert.throws(() => readMarketPlan(draft.replace('"US"', '"UK"'), today))
  assert.throws(() => parse({...direction, keywords:['aa\nbb']}))
  assert.throws(() => mergeMarketKeywords('', [{keywords:Array.from({length:101},(_,i) => 'term '+i)}]))
})
