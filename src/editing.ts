import { clean, emptyParagraph, formula, isBlock, parse, type MarkdownOptions } from './markdown.js'

export function closest(node: Node, selector: string) {
  return (
    (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>(selector) ?? null
  )
}

export function select(node: Node, collapse?: 'start' | 'end') {
  const r = document.createRange()
  r.selectNodeContents(node)
  if (collapse) r.collapse(collapse === 'start')
  setRange(r)
}

export function setRange(range: Range) {
  const selection = window.getSelection()!
  selection.removeAllRanges()
  selection.addRange(range)
}

export function after(node: Node) {
  const r = document.createRange()
  r.setStartAfter(node)
  r.collapse(true)
  setRange(r)
}

export function insertInline(range: Range, node: Node) {
  range.deleteContents()
  range.insertNode(node)
  after(node)
}

function topLevelBlock(root: HTMLElement, node: Node) {
  while (node !== root && node.parentNode && node.parentNode !== root) node = node.parentNode
  return node
}

export function intersectsBlock(root: HTMLElement, range: Range, protectedOnly = false) {
  const selector = protectedOnly ? '[data-fo-protected]' : '[data-fo-block]'
  for (const block of root.querySelectorAll(selector)) {
    if (range.intersectsNode(block)) return true
  }
  return false
}

// A collapsed deletion at the edge of a paragraph can target the neighboring
// atom. Ignore placeholder breaks, but never skip visible inline content.
export function adjacentBlock(root: HTMLElement, range: Range, backward: boolean) {
  const current = topLevelBlock(root, range.startContainer)
  let neighbor: Node | null
  if (current === root) {
    neighbor = root.childNodes[range.startOffset - (backward ? 1 : 0)]
  } else {
    neighbor = backward ? current.previousSibling : current.nextSibling
  }
  if (!(neighbor instanceof HTMLElement) || !neighbor.hasAttribute('data-fo-block')) return
  if (current !== root) {
    const edge = range.cloneRange()
    if (backward) edge.setStart(current, 0)
    else edge.setEnd(current, current.childNodes.length)
    if (hasContent(edge.cloneContents())) return
  }
  return neighbor
}

function listItem(root: HTMLElement, range: Range) {
  const item = closest(range.commonAncestorContainer, 'li')
  return root.contains(item) ? item : null
}

// Simple items have bare inline children. Once an item contains blocks, give
// each run of prose its own paragraph so arrows and formula exits land in it.
function wrapItemText(item: HTMLElement) {
  let p = document.createElement('p')
  for (const child of Array.from(item.childNodes)) {
    if (!isBlock(child)) p.append(child)
    else if (p.hasChildNodes()) {
      // Promoting an empty inline formula can leave zero-length text nodes.
      if (hasContent(p)) child.before(p)
      p = document.createElement('p')
    }
  }
  if (hasContent(p)) item.append(p)
}

export function besideBlock(node: HTMLElement, left = false) {
  const sibling = left ? node.previousElementSibling : node.nextElementSibling
  if (sibling && !sibling.matches('hr,.fo-math,table,[data-fo-block],ul,ol')) return sibling
  const p = emptyParagraph()
  if (left) node.before(p)
  else node.after(p)
  return p
}

export function insertBlock(root: HTMLElement, range: Range, node: HTMLElement, topLevel = false) {
  const parent = topLevel ? root : (listItem(root, range) ?? root)
  range.deleteContents()
  const block = topLevelBlock(parent, range.startContainer)
  if (block === parent) {
    range.insertNode(node)
  } else {
    const tail = document.createRange()
    tail.setStart(range.startContainer, range.startOffset)
    tail.setEndAfter(block)
    const rest = tail.extractContents()
    parent.insertBefore(node, block.nextSibling)
    if (hasContent(rest)) node.after(rest)
    if (!hasContent(block)) block.parentNode?.removeChild(block)
  }
  if (parent !== root) wrapItemText(parent)
  select(besideBlock(node), 'start')
}

export function hasContent(node: Node) {
  return (
    !!clean(node.textContent ?? '') ||
    ((node instanceof Element || node instanceof DocumentFragment) &&
      !!node.querySelector('img,.fo-math,hr,table,[data-fo-block]'))
  )
}

// Code has no browser formatting command. A zero-width character keeps an empty
// run focusable until the first keystroke. It is omitted from the Markdown.
export function toggleCode(range: Range) {
  const code = closest(range.startContainer, 'code')
  if (code && code.contains(range.endContainer)) {
    if (range.collapsed) {
      const end = document.createTextNode('\u200b')
      code.after(end)
      select(end, 'end')
    } else {
      const text = document.createTextNode(code.textContent)
      code.replaceWith(text)
      select(text)
    }
  } else {
    const el = document.createElement('code')
    el.textContent = range.toString() || '\u200b'
    const collapsed = range.collapsed
    insertInline(range, el)
    select(el, collapsed ? 'end' : undefined)
  }
}

type Point = { path: number[]; offset: number }
function position(root: Node, node: Node, offset: number): Point {
  const path: number[] = []
  while (node !== root && node.parentNode) {
    path.unshift(Array.prototype.indexOf.call(node.parentNode.childNodes, node))
    node = node.parentNode
  }
  return { path, offset }
}

export class History {
  private past: Snapshot[] = []
  private future: Snapshot[] = []
  private lastTyping = 0
  constructor(private root: HTMLElement) {}
  get canUndo() {
    return !!this.past.length
  }
  get canRedo() {
    return !!this.future.length
  }
  clear() {
    this.past = []
    this.future = []
    this.lastTyping = 0
  }
  private capture(range: Range) {
    return {
      dom: this.root.cloneNode(true),
      start: position(this.root, range.startContainer, range.startOffset),
      end: position(this.root, range.endContainer, range.endOffset),
    }
  }
  // Capture the static DOM now, but add it to history only on the first
  // change. A visit to a formula leaves undo and redo untouched.
  begin(range: Range) {
    let snapshot: Snapshot | undefined = this.capture(range)
    return () => {
      if (!snapshot) return
      this.past.push(snapshot)
      if (this.past.length > 80) this.past.shift()
      this.lastTyping = 0
      this.future = []
      snapshot = undefined
    }
  }
  record(range: Range, typing = false) {
    if (!typing || !range.collapsed || Date.now() - this.lastTyping > 650) {
      this.begin(range)()
    }
    this.lastTyping = typing ? Date.now() : 0
    this.future = []
  }
  move(range: Range, redo: boolean) {
    const from = redo ? this.future : this.past
    const to = redo ? this.past : this.future
    const item = from.pop()
    if (!item) return
    to.push(this.capture(range))
    this.lastTyping = 0
    this.root.replaceChildren(...item.dom.childNodes)
    const resolve = (p: Point) => p.path.reduce<Node>((node, i) => node.childNodes[i], this.root)
    const r = document.createRange()
    r.setStart(resolve(item.start), item.start.offset)
    r.setEnd(resolve(item.end), item.end.offset)
    setRange(r)
    return true
  }
}
type Snapshot = { dom: Node; start: Point; end: Point }

// Only inspect the current text run. Never reparse an entire paragraph while
// typing, which would replace the selection, links, and live composition text.
export function completeMarkup(
  root: HTMLElement,
  range: Range,
  data: string | null,
  history: History,
  inlineFractions?: MarkdownOptions['inlineFractions'],
) {
  if (!data || !'*_`~$'.includes(data) || !range.collapsed) return
  const node = range.startContainer
  if (node.nodeType !== Node.TEXT_NODE || closest(node, 'pre,code,.fo-math')) return
  const text = node.textContent!.slice(0, range.startOffset)
  const display = text.match(/^\$\$([^$]+)\$\$$/)
  const match =
    display ?? text.match(/(?<![\\*_~`$])(\*\*|~~|__|\*|_|`|\$)([^\s*_~`$](?:.*?[^\s])?)\1$/)
  if (!match) return
  let replacement: Node
  if (display && closest(node, 'td,th')) return
  if (display) replacement = formula(display[1], true)
  else {
    const p = parse(match[0], { inlineFractions }).firstElementChild
    if (!p?.matches('p') || p.childNodes.length !== 1 || !p.firstElementChild) return
    replacement = p.firstElementChild
  }
  history.record(range)
  range.setStart(node, range.startOffset - match[0].length)
  if (display) insertBlock(root, range, replacement as HTMLElement)
  else insertInline(range, replacement)
}

// A caret next to math can sit inside a text node, an enclosing mark
// or the paragraph itself. Skip empty text runs created by Range.insertNode.
export function adjacentMath(root: HTMLElement, range: Range, direction: -1 | 1) {
  const left = direction < 0
  let node = range.startContainer
  let offset = range.startOffset
  while (root.contains(node)) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (offset !== (left ? 0 : node.textContent!.length)) return
    } else {
      const next: Node | undefined = node.childNodes[offset - (left ? 1 : 0)]
      if (next) {
        if (next instanceof HTMLElement && next.hasAttribute('data-fo-block')) return
        if (next instanceof HTMLElement && next.matches('.fo-math')) return next
        if (next.nodeType === Node.TEXT_NODE && next.textContent) return
        if (next instanceof Element && !next.hasChildNodes()) return
        node = next
        offset = left ? next.childNodes.length : 0
        continue
      }
    }
    if (node === root || !node.parentNode) return
    offset = Array.prototype.indexOf.call(node.parentNode.childNodes, node) + (left ? 0 : 1)
    node = node.parentNode
  }
}

// A display formula can split a paragraph before the user enters a single
// symbol. Keep a copy of just that block so an empty visit can be discarded.
export function insertDraft(root: HTMLElement, range: Range, node: HTMLElement) {
  const block = listItem(root, range) ?? topLevelBlock(root, range.startContainer)
  if (!range.collapsed || block === root) {
    insertBlock(root, range, node)
    return
  }
  const original = block.cloneNode(true)
  const parent = block.parentNode!
  const point = position(block, range.startContainer, range.startOffset)
  const previous = block.previousSibling
  const following = block.nextSibling
  insertBlock(root, range, node)
  return () => {
    const split = document.createRange()
    split.selectNodeContents(parent)
    if (previous) split.setStartAfter(previous)
    if (following) split.setEndBefore(following)
    split.deleteContents()
    split.insertNode(original)
    const caret = document.createRange()
    caret.setStart(
      point.path.reduce<Node>((n, i) => n.childNodes[i], original),
      point.offset,
    )
    caret.collapse(true)
    return caret
  }
}
