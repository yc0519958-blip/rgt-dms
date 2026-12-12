import {test} from 'node:test'
import assert from 'node:assert/strict'
import {parseRows,estimate,review} from '../frontend/src/views/trade.mjs'
const day='2026-12-10'
const cfg={marginPct:20,freightPct:30,limit:20}
const quote=(asin,family='')=>({asin,family,day,numbers:[100,20,5,220,20,10,5,6000,10,100,100,3]})
test('Freight uses actual or volume weight and rounds each additional unit up',()=>{
 const n=quote('A').numbers
 assert.equal(estimate(n).freight,16)
 n[3]=200
 assert.equal(estimate(n).freight,13)
 n[6]=12
 assert.equal(estimate(n).weight,400)
 assert.equal(estimate(n).freight,19)
})
test('Weighted conversion and missing data stay distinct from zero',()=>{
 const sales=[{day,asin:'A',numbers:[100,10,3,4,0,5]},{day,asin:'B',numbers:[500,90,1,1,0,-5]}]
 const r=review({quotes:[quote('A'),quote('B')],sales},day,7,cfg)
 assert.equal(r.current.cvr,0.04)
 assert.equal(r.previous.cvr,null)
 assert.equal(r.current.days,1)
 assert.deepEqual(r.picks.map(p=>p.asin),['A'])
 assert.equal(r.picks[0].proven,false)
})
test('Stale quotes, high freight, repeated families, previous picks and no conversion cannot fill the quota',()=>{
 const quotes=[quote('A','x'),quote('B','X'),quote('C'),quote('D'),quote('E'),quote('F')]
 quotes[2].numbers[8]=45
 quotes[3].day='2026-11-24'
 const r=review({quotes,picked:[{asin:'F',family:''}],sales:[{day,asin:'E',numbers:[500,100,0,0,0,0]}]},day,7,cfg)
 assert.deepEqual(r.picks.map(p=>p.asin),['A'])
 const costly=r.rows.find(row=>row.asin==='C')
 assert.equal(costly.cap,30)
 assert.equal(costly.gap,21)
})
test('Import rejects empty costs, malformed dates and duplicate keys',()=>{
 const line='2026-12-10,B012345678,,100,10,1,1,0,3'
 assert.equal(parseRows(line,'sales')[0].numbers[1],10)
 assert.throws(()=>parseRows(line+'\n'+line,'sales'))
 assert.throws(()=>parseRows(line.replace('100,10','100,'),'sales'))
 assert.throws(()=>parseRows(line.replace('12-10','02-30'),'sales'))
})
