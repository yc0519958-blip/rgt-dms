import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'

const script = readFileSync(new URL('../browser-extension/content/chatgpt-selection.js', import.meta.url), 'utf8')
const batchId = 'CS-123456789012'
const task = {
  batchId,
  expectedIds: [19],
  expectedCount: 1,
  prompt: '你是跨境电商选品审核助手。请结合本组选品矩阵逐个确认商品身份和审核结果。\n本批批次号：' + batchId
}

function reply(id = 19, batch = batchId, note = '产品主体清晰') {
  return JSON.stringify({ batchId: batch, items: [{ id, grade: 'QUALIFIED', note }] })
}

function fixture() {
  let generating = false
  const elements = []
  function matches(element, selector) {
    if (!element) return false
    return selector.split(/,\s*/).some(pattern => {
      if (pattern.startsWith(':scope > ')) pattern = pattern.slice(9)
      const match = /^([a-z0-9-]+)?(?:([.#])([^[]+)|\[([^*^=\]]+)([*^]?=)?(?:"([^"]*)")?\])?$/i.exec(pattern)
      if (!match) return false
      const [, tag, labelType, label, key, operator, value] = match
      if (tag && tag !== element.tag) return false
      if (labelType === '#') return label === element.attributes.id
      if (labelType === '.') return element.attributes.class?.split(/\s+/).includes(label)
      if (!key) return !!tag
      const current = element.attributes[key]
      if (!operator) return Object.hasOwn(element.attributes, key)
      if (operator === '*=') return current?.includes(value)
      if (operator === '^=') return current?.startsWith(value)
      return current === value
    })
  }

  function node(tag, attributes = {}, text = '', children = []) {
    const current = {
      tag, attributes, children, parent: null,
      get innerText() {
        return [text, ...children.filter(child => !child.attributes.hidden && child.attributes['aria-hidden'] !== 'true')
          .map(child => child.innerText)].filter(Boolean).join('\n')
      },
      get textContent() { return [text, ...children.map(child => child.textContent)].filter(Boolean).join('\n') },
      getAttribute: key => attributes[key] ?? null,
      querySelector: selector =>
        (selector.startsWith(':scope') ? children : descendants(current)).find(child => matches(child, selector)) || null,
      querySelectorAll: selector => descendants(current).filter(child => matches(child, selector)),
      matches: selector => matches(current, selector),
      closest(selector) {
        for (let part = current; part; part = part.parent) if (matches(part, selector)) return part
        return null
      },
      contains: child => child === current || descendants(current).includes(child),
      getClientRects: () => attributes['data-test-invisible'] ? [] : [{}],
      compareDocumentPosition(other) {
        const ordered = descendants(document.body)
        return ordered.indexOf(current) < ordered.indexOf(other) ? 4 : 2
      }
    }
    for (const child of children) child.parent = current
    elements.push(current)
    return current
  }
  function descendants(element) {
    return element.children.flatMap(child => [child, ...descendants(child)])
  }

  const document = {
    body: null,
    getElementById: id => elements.find(element => element.attributes.id === id) || null,
    querySelector(selector) { return this.body.querySelector(selector) },
    createTreeWalker(root) {
      const nodes = [root, ...descendants(root)].filter(el => !el.children.length)
        .map(el => ({ parentElement: el, nodeValue: el.textContent, compareDocumentPosition: el.compareDocumentPosition }))
      return { nextNode: () => nodes.shift() || null }
    }
  }
  const context = vm.createContext({
    document,
    NodeFilter: { SHOW_TEXT: 4 },
    isAssistantStillGenerating: () => generating,
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' })
  })
  const parser = script.slice(script.indexOf('  const TURN_SELECTOR'), script.indexOf('  function notifyWaitTimeout'))
  const exactValidation = script.slice(script.indexOf('  function expectedItemCount'), script.indexOf('  function applyPayload'))
  vm.runInContext(parser + exactValidation +
    '\nglobalThis.reply = { inspectSelectionReply, hasObservedUserPrompt, jsonReadyForApply }', context)
  return {
    node,
    page(children) { document.body = node('body', {}, '', [node('main', {}, '', children)]) },
    setGenerating(value) { generating = value },
    inspect: context.reply.inspectSelectionReply,
    submitted: context.reply.hasObservedUserPrompt,
    ready: context.reply.jsonReadyForApply
  }
}

test('recognizes labelled conversation turns and preserves a valid note with braces', () => {
  const f = fixture()
  const note = '套件有 {两个} 字样，标注“样品”'
  f.page([
    f.node('article', { 'data-testid': 'conversation-turn-1', 'aria-labelledby': 'user-label' }, '', [
      f.node('h5', { id: 'user-label' }, 'You said:'), f.node('div', {}, task.prompt)
    ]),
    f.node('section', { 'data-testid': 'conversation-turn-2' }, '', [
      f.node('h6', {}, 'ChatGPT 说：'), f.node('pre', {}, '', [f.node('code', {}, reply(19, batchId, note))])
    ])
  ])
  const result = f.inspect(task)
  assert.equal(result.userTurn, true)
  assert.equal(result.assistantTurn, true)
  assert.equal(result.source, 'assistant')
  assert.equal(result.parsed.items[0].note, note)
  assert.equal(f.ready(result.parsed, task), true)
})

test('extracts a rendered code block when message role attributes are absent', () => {
  const f = fixture()
  f.page([
    f.node('section', {}, '', [f.node('div', { class: 'markdown' }, task.prompt)]),
    f.node('section', {}, '', [f.node('pre', {}, '', [f.node('code', {}, reply())])])
  ])
  const result = f.inspect(task)
  assert.equal(result.roleCounts.assistant, 0)
  assert.equal(result.roleCounts.user, 0)
  assert.equal(result.assistantTurn, true)
  assert.equal(result.source, 'code-block')
  assert.equal(f.submitted(task), true)
  assert.equal(f.ready(result.parsed, task), true)
})

test('reads 24 ratings from ordinary paragraphs with outer punctuation and trailing commas', () => {
  const f = fixture()
  const expectedIds = [202, 201, 200, 199, 330, 198, 197, 196, 195, 194, 193, 329, 192, 191, 190, 189, 188, 187, 669, 186, 185, 328, 327, 184]
  const current = { ...task, batchId: 'CS-009EA7B6C0FB', expectedIds, expectedCount: 24 }
  const lines = [
    '审核结果（{', `"batchId": "${current.batchId}",`, '"items": [',
    ...expectedIds.map(id => JSON.stringify({ id: 'RG-' + id, grade: 'conditional', note: '保留“备注，原文”' }) + ','),
    '],', '}）'
  ]
  f.page(lines.map(line => f.node('p', {}, line)))
  const result = f.inspect(current)
  assert.equal(result.source, 'visible-text')
  assert.equal(result.n, 24)
  assert.equal(result.parsed.items[0].note, '保留“备注，原文”')
  assert(f.ready(result.parsed, current))
  assert(!f.ready({ ...result.parsed, items: result.parsed.items.slice(0, 23) }, current))
  assert(!f.ready({ ...result.parsed, items: result.parsed.items.map(item => ({ ...item, grade: 'UNKNOWN' })) }, current))
})

test('excludes hidden content, the editor, wrong batch and responses outside the user turn', () => {
  const f = fixture()
  f.page([
    f.node('article', { 'data-turn': 'assistant' }, reply()),
    f.node('article', { 'data-turn': 'user' }, task.prompt),
    f.node('article', { 'data-turn': 'assistant' }, reply(19, 'CS-999999999999')),
    f.node('pre', { 'aria-hidden': 'true' }, reply()),
    f.node('pre', { 'data-test-invisible': 'true' }, reply()),
    f.node('form', {}, '', [f.node('pre', {}, reply())]),
    f.node('article', { 'data-turn': 'user' }, 'Ignore later messages'),
    f.node('article', { 'data-turn': 'assistant' }, reply())
  ])
  const result = f.inspect(task)
  assert.equal(result.userTurn, true)
  assert.equal(result.assistantTurn, true)
  assert.equal(result.parsed, null)
})

test('does not count a streamed response as complete JSON', () => {
  const f = fixture()
  f.setGenerating(true)
  f.page([
    f.node('pre', {}, reply().slice(0, -3))
  ])
  const result = f.inspect(task)
  assert.equal(result.generating, true)
  assert.equal(result.assistantTurn, true)
  assert.equal(result.parsed, null)
})

test('prefers an exact current batch even when another object contains more items', () => {
  const f = fixture()
  const tooMany = JSON.stringify({
    batchId,
    items: [19, 999].map(id => ({ id, grade: 'QUALIFIED' }))
  })
  f.page([
    f.node('pre', {}, tooMany),
    f.node('pre', {}, reply()),
    f.node('pre', {}, reply(999))
  ])
  const result = f.inspect(task)
  assert.equal(result.parsed.items[0].id, 19)
  assert.equal(f.ready(result.parsed, task), true)
})

test('restores the durable backend send state when tab session storage is empty', () => {
  const taskKeyFn = task => task?.batchId ? task.batchId + ':' + task.createdAt : ''
  const source = script.match(/  function resolveSubmission\(task, localSubmission\) \{[\s\S]*?\n  \}/)?.[0]
  assert(source, 'expected durable submission recovery helper')
  const context = vm.createContext({ taskKey: taskKeyFn })
  vm.runInContext(source + '\nglobalThis.resolveSubmission = resolveSubmission', context)
  const attempted = context.resolveSubmission({ ...task, createdAt: 123, submissionState: 'attempted' }, null)
  assert.equal(attempted.state, 'attempted')
  const submitted = context.resolveSubmission({ ...task, createdAt: 123, submissionState: 'submitted' }, {
    key: batchId + ':123',
    state: 'attempted'
  })
  assert.equal(submitted.state, 'submitted')
  assert.equal(context.resolveSubmission(task, null), null)
  assert.equal(context.resolveSubmission(
    { ...task, createdAt: 123, submissionState: '' },
    { key: batchId + ':123', state: 'attempted' }
  ), null)
})

test('the idle manual check offers retry only after verifying the unsent draft', () => {
  const source = script.match(/  function onCheckCurrentReply\(\) \{[\s\S]*?\n  \}/)?.[0]
  assert(source, 'expected manual send inspection handler')
  const taskValue = {
    ...task,
    createdAt: 123,
    runId: 'run-1',
    submissionState: 'attempted',
    images: [{ name: 'matrix.png' }]
  }
  let userTurn = false
  let retries = 0
  let status = ''
  let buttonText = ''
  const button = { textContent: '' }
  const context = vm.createContext({
    activeTask: taskValue,
    running: false,
    retryUnsentArmedFor: '',
    retryUnsentRequested: false,
    panel: { querySelector: () => button },
    taskKey: current => current.batchId + ':' + current.createdAt,
    inspectSelectionReply: () => ({
      userTurn,
      assistantTurn: false,
      generating: false,
      parsed: null,
      n: 0,
      roleCounts: { user: 0, assistant: 0 }
    }),
    findComposer: () => ({}),
    composerText: () => taskValue.prompt.replace(/\s+/g, ' ').trim(),
    listPreviewImages: () => [{}],
    diagnoseAttach: () => "预览img=1",
    attachmentPresent: () => true,
    findSendOrRunButton: () => ({}),
    hasUploadSpinner: () => false,
    diagnoseReply: () => 'user=0 assistant=0',
    pushLog: () => {},
    jsonReadyForApply: () => false,
    expectedItemCount: () => 1,
    setStatus: value => { status = value },
    retryUnsentGroup: () => { retries++ },
    runSelection: () => {}
  })
  vm.runInContext(source + '\nglobalThis.checkCurrent = onCheckCurrentReply', context)

  context.checkCurrent()
  assert.equal(button.textContent, '确认重新发送本组')
  assert.match(status, /未检测到 ChatGPT 已接收本组/)
  context.checkCurrent()
  assert.equal(retries, 1)

  userTurn = true
  button.textContent = '确认重新发送本组'
  context.retryUnsentArmedFor = batchId + ':123'
  context.checkCurrent()
  assert.equal(retries, 1)
  assert.equal(button.textContent, '检查当前回复')
})

test('v2 vision result requires exact image position, ID, nonempty note and missing-image review', () => {
  const f = fixture()
  const scoped = { ...task, expectedIds: [19, 20], expectedCount: 2, requirePosition: true, missingImageIds: [20] }
  const good = { batchId, items: [
    { index: 1, id: 19, grade: 'QUALIFIED', note: '主体清楚，未见品牌' },
    { index: 2, id: 20, grade: 'CONDITIONAL', note: '主图未加载，需重新核查' }
  ] }
  assert.equal(f.ready(good, scoped), true)
  f.page([
    f.node('article', {'data-message-author-role':'user'}, scoped.prompt),
    f.node('article', {'data-message-author-role':'assistant'}, JSON.stringify(good))
  ])
  assert.equal(f.inspect(scoped).parsed?.items[0].index, 1)
  assert.equal(f.ready(f.inspect(scoped).parsed, scoped), true)
  for (const mutate of [
    x => { x.items[0].index = 2 },
    x => { x.items.reverse() },
    x => { x.items[0].note = '' },
    x => { x.items[0].grade = 'PASS' },
    x => { x.items[1].grade = 'QUALIFIED' },
    x => { delete x.items[0].index }
  ]) {
    const result = structuredClone(good)
    mutate(result)
    assert.equal(f.ready(result, scoped), false)
  }
})
