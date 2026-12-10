import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'

const source = readFileSync(new URL('../browser-extension/content/chatgpt-selection.js', import.meta.url), 'utf8')
const section = (a,b) => source.slice(source.indexOf('  function '+a+'('), source.indexOf(b, source.indexOf('  function '+a+'(')))
const task = { batchId:'CS-123', createdAt:123, prompt:'审核本批次 CS-123', images:[{name:'matrix.png'}] }

function fixture() {
  let buttons = [], previews = [], composer = { innerText:'' }, spinner = false
  const storage = new Map()
  const c = vm.createContext({
    PREPARED_DRAFT_KEY:'draft', preparedDraft:null,
    location:{href:'https://chatgpt.com/c/123'},
    sessionStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},
    findComposer:()=>composer, composerRoot:()=>({querySelectorAll:()=>buttons}),
    isInConversationThread:()=>false, listPreviewImages:()=>previews,
    hasUploadSpinner:()=>spinner, taskKey:t=>t.batchId+':'+t.createdAt
  })
  vm.runInContext(
    section('buttonLabel','  function findSendOrRunButton')+
    section('listAttachmentChips','  /** 门闸')+
    section('attachmentsEmpty','  async function previewReady')+
    section('draftSnapshot','  async function attachMatrixImages')+
    section('composerText','  function hasSubmittedPrompt')+
    '\nglobalThis.api={listAttachmentChips, attachmentsEmpty, rememberPreparedDraft, matchesPreparedDraft, composerText}',c)
  const button = (label, {hidden=false, scope=false, testId=''}={})=>({
    getAttribute:k=>k==='aria-label'?label:k==='data-testid'?testId:'',
    textContent:'', getBoundingClientRect:()=>({width:24,height:24}),
    closest:selector=>selector.startsWith('[hidden]') ? (hidden?{}:null) : (scope?{}:null)
  })
  return { ...c.api, c, button, setButtons:v=>buttons=v, setPreviews:v=>previews=v,
    setText:v=>composer.innerText=v, setSpinner:v=>spinner=v }
}

test('empty composer with ordinary upload controls does not trigger draft protection',()=>{
  const f=fixture()
  f.setText('\u200b\ufeff\n')
  f.setButtons([f.button('Upload files'),f.button('Add photos and files'),f.button('添加附件'),f.button('附件',{testId:'upload-button'}),f.button('Remove file',{hidden:true})])
  assert.equal(f.composerText(),'')
  assert.equal(f.listAttachmentChips().length,0)
  assert.equal(f.attachmentsEmpty(),true)
})

test('actual attachments and pending upload remain protected',()=>{
  const f=fixture()
  f.setButtons([f.button('Upload files'),f.button('Remove file matrix.png'),f.button('Remove',{scope:true})])
  assert.equal(f.listAttachmentChips().length,2)
  assert.equal(f.attachmentsEmpty(),false)
  f.setButtons([])
  f.setSpinner(true)
  assert.equal(f.attachmentsEmpty(),false)
})

test('only a previously prepared identical batch and image identity is resumed',()=>{
  const f=fixture()
  f.setText(task.prompt)
  f.setPreviews([{src:'blob:matrix-1'}])
  f.setButtons([f.button('Remove file')])
  assert.equal(f.matchesPreparedDraft(task),false)
  assert.equal(f.rememberPreparedDraft(task),true)
  assert.equal(f.matchesPreparedDraft(task),true)
  f.c.preparedDraft=null // content script restarted, same tab and draft
  assert.equal(f.matchesPreparedDraft(task),true)
  assert.equal(f.matchesPreparedDraft({...task,createdAt:456}),false)
  f.setPreviews([{src:'blob:other-image'}])
  assert.equal(f.matchesPreparedDraft(task),false)
  f.setPreviews([{src:'blob:matrix-1'}])
  f.setText(task.prompt+' 用户手动内容')
  assert.equal(f.matchesPreparedDraft(task),false)
  f.setText(task.prompt)
  f.c.location.href='https://chatgpt.com/c/other'
  assert.equal(f.matchesPreparedDraft(task),false)
})
