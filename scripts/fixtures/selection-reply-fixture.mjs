import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const script = readFileSync(new URL('../../browser-extension/content/chatgpt-selection.js', import.meta.url), 'utf8')

export function createSelectionReplyFixture(sendMessage) {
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
    chrome: { runtime: { sendMessage } }, setTimeout, clearTimeout,
    NodeFilter: { SHOW_TEXT: 4 },
    isAssistantStillGenerating: () => generating,
    getComputedStyle: () => ({ display: 'block', visibility: 'visible' })
  })
  const parser = script.slice(script.indexOf('  const TURN_SELECTOR'), script.indexOf('  function notifyWaitTimeout'))
  const exactValidation = script.slice(script.indexOf('  function expectedItemCount'), script.indexOf('  function applyPayload'))
  const apply = script.slice(script.indexOf('  function applyPayload'), script.indexOf('  function applyPayload') + script.slice(script.indexOf('  function applyPayload')).indexOf('\n  }') + 4)
  vm.runInContext(parser + exactValidation + apply +
    '\nglobalThis.reply = { inspectSelectionReply, hasObservedUserPrompt, jsonReadyForApply, applyPayload }', context)
  return {
    node,
    page(children) { document.body = node('body', {}, '', [node('main', {}, '', children)]) },
    setGenerating(value) { generating = value },
    inspect: context.reply.inspectSelectionReply,
    submitted: context.reply.hasObservedUserPrompt,
    ready: context.reply.jsonReadyForApply,
    apply: context.reply.applyPayload
  }
}
