import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mergeCollectionJobs } from '../frontend/src/utils/collection-sync.mjs'
const batch = {batchId:'b1',serverJobId:12,site:'US',status:'FAILED',createdAt:2000,tasks:[
  {keyword:'coaster',status:'COMPLETED',ingestedCount:7},
  {keyword:'lamp',status:'FAILED',error:'第1页不完整',ingestedCount:2},
  {keyword:'rug',status:'CANCELLED',ingestedCount:0}
]}
test('merge live browser and server job without double counting',()=>{
  const server=[{id:12,rowKey:'keyword-12',rowKind:'keyword-batch',status:'RUNNING',createdAt:1000}]
  const rows=mergeCollectionJobs(server,[],batch)
  assert.equal(rows.length,1)
  assert.equal(rows[0].status,'FAILED')
  assert.equal(rows[0].successItems,1)
  assert.equal(rows[0].failedItems,2)
  assert.equal(rows[0].ingestedCount,9)
  assert.equal(server[0].status,'RUNNING')
})
test('local batch appears even without backend job and stays separate from ordinary crawl',()=>{
  const rows=mergeCollectionJobs([], [{id:12,createdAt:1000}], {...batch,serverJobId:null})
  assert.equal(rows.length,2)
  assert.equal(rows[0].rowKind,'local-batch')
  assert.deepEqual(rows[0].keywords,['coaster','lamp','rug'])
  assert.equal(rows[1].rowKind,'crawl')
})
test('unrelated server batch not merged merely because of keyword',()=>{
  const rows=mergeCollectionJobs([{id:13,batchId:'other',keywords:['coaster'],status:'COMPLETED'}],[],batch)
  assert.equal(rows.length,2)
  assert.equal(rows.find(r=>r.id===13).successItems,undefined)
})
test('matching batch ID works without server job ID',()=>{
  const rows=mergeCollectionJobs([{id:12,batchId:'b1',rowKind:'keyword-batch'}],[],{...batch,serverJobId:null})
  assert.equal(rows.length,1)
  assert.equal(rows[0].taskDetails.length,3)
})
