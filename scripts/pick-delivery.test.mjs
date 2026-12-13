import { test } from 'node:test'
import assert from 'node:assert/strict'
import { deliveryCSV } from '../frontend/src/views/delivery.mjs'

test('exports only recommendations and never gives unpriced products a made-up cost',()=>{
  const score={points:39, factors:[{label:'瑞典需求',basis:'同款有8条评价'}],
    cost:{grams:40,freight:21.4,margin:0.3,profit:35}}
  const item={title:'=SUM(2,2)\n"test"',keyword:'travel bag'}
  const csv=deliveryCSV(['SELECT','SAMPLE','VERIFY','RESERVE','HOLD'].map((state,i)=>({
    state,score,item:{...item,asin:'B00000000'+i},rank:i+1
  })))
  assert.ok(csv.startsWith('\uFEFF'))
  const rows=csv.split('\r\n')
  assert.equal(rows.length,3)
  assert.match(rows[1],/已核价入选.*21\.40.*35\.00.*30\.00%/)
  assert.match(rows[1],/'=SUM\(2,2\) ""test""/)
  assert.match(rows[2],/待核价.*同款有8条评价.*待报价/)
  assert.doesNotMatch(rows[2],/21\.40/)
})
