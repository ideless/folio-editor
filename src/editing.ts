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
  prepareInlineInsertion(range)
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

export const caretBlocks = ':is(div.fo-math,pre,table):not([data-fo-block])'
const paragraphSelector = 'p,div:not(.fo-math,[data-fo-block])'
export const textBlocks = paragraphSelector + ',h1,h2,h3,h4,h5,h6'

function atom(node: Node | null | undefined) {
  if (node instanceof HTMLElement && node.matches(caretBlocks)) return node
}

// A boundary is a real DOM position in the parent, never a placeholder
// paragraph. Consecutive atoms share one position between them.
export function blockBoundary(range: Range) {
  if (!range.collapsed) return
  const { childNodes } = range.startContainer
  const left = atom(childNodes[range.startOffset - 1])
  const right = atom(childNodes[range.startOffset])
  if (left || right) return { left, right }
}

export function selectedBlock(range: Range) {
  if (range.startContainer === range.endContainer && range.endOffset === range.startOffset + 1)
    return atom(range.startContainer.childNodes[range.startOffset])
}

export function blockEdge(block: Element, side: 'before' | 'after') {
  const caret = document.createRange()
  if (side === 'before') caret.setStartBefore(block)
  else caret.setStartAfter(block)
  return caret
}

// The margin can belong to the list, editor or its host. Only accept
// hits close to a block's edge, leaving unrelated controls alone.
export function blockAtEdge(root: HTMLElement, event: MouseEvent) {
  const target = event.target as Element
  const inside = root.contains(target)
  if (!inside && !target.contains(root)) return
  if (!inside) {
    const { left, right } = root.getBoundingClientRect()
    if (Math.min(Math.abs(event.clientX - left), Math.abs(event.clientX - right)) > 12) return
  }
  const hit = inside && target.closest<HTMLElement>(caretBlocks)
  if (hit && !root.contains(hit)) return
  if (!hit && inside && target !== root && !target.matches('li,ol,ul,blockquote')) return
  const blocks = hit ? [hit] : root.querySelectorAll<HTMLElement>(caretBlocks)
  for (const block of blocks) {
    if (block.closest('[data-fo-block]')) continue
    const rect = block.getBoundingClientRect()
    if (event.clientY < rect.top || event.clientY >= rect.bottom) continue
    if (event.clientX >= rect.left - 12 && event.clientX <= rect.left + 3)
      return { block, side: 'before' as const }
    if (event.clientX >= rect.right - 3 && event.clientX <= rect.right + 12)
      return { block, side: 'after' as const }
  }
}

export function atTextEdge(range: Range, block: HTMLElement, left: boolean) {
  return range.collapsed && selectionAtEdge(range, block, left)
}

function selectionAtEdge(range: Range, block: HTMLElement, left: boolean) {
  const rest = range.cloneRange()
  rest.collapse(left)
  if (left) rest.setStart(block, 0)
  else rest.setEnd(block, block.childNodes.length)
  return !hasContent(rest.cloneContents())
}

const inlineStyles = 'a,b,strong,i,em,s,strike,del,code'

// Work on the editor's cloned range so copying never changes the selection.
export function clipboardFragment(root: HTMLElement, range: Range) {
  const start = closest(range.startContainer, '[data-fo-block],.fo-math')
  const end = closest(range.endContainer, '[data-fo-block],.fo-math')
  if (start) range.setStartBefore(start)
  if (end) range.setEndAfter(end)

  // Include fully selected wrappers in the deletion too. Otherwise cutting
  // the label of a link, for example, would leave an empty link behind.
  for (const left of [true, false]) {
    const node = left ? range.startContainer : range.endContainer
    let el = closest(node, inlineStyles)
    while (el && root.contains(el) && selectionAtEdge(range, el, left)) {
      if (left) range.setStartBefore(el)
      else range.setEndAfter(el)
      el = el.parentElement?.closest<HTMLElement>(inlineStyles) ?? null
    }
  }

  const fragment = range.cloneContents()
  // cloneContents omits the common ancestor and everything above it.
  // Keep inline styles even for a substring, but only carry a block's
  // marker when the selection covers its contents.
  const common = range.commonAncestorContainer
  let parent = common instanceof HTMLElement ? common : common.parentElement
  for (; parent && parent !== root; parent = parent.parentElement) {
    if (parent.matches('p,div')) continue
    if (parent.matches('li,blockquote,pre,h1,h2,h3,h4,h5,h6')) {
      if (!selectionAtEdge(range, parent, true) || !selectionAtEdge(range, parent, false)) break
    } else if (!parent.matches(inlineStyles + ',span,ul,ol,tr,thead,tbody,table')) break
    const wrapper = parent.cloneNode(false) as HTMLElement
    if (parent.matches('ol')) {
      const index = Array.from(parent.children).findIndex((li) => range.intersectsNode(li))
      wrapper.setAttribute('start', String(Number(parent.getAttribute('start') ?? 1) + index))
    }
    wrapper.append(fragment)
    fragment.append(wrapper)
  }
  return fragment
}

export function textEdge(target: Element, end: boolean) {
  const caret = document.createRange()
  caret.selectNodeContents(target)
  if (end && target.lastChild instanceof Element && target.lastChild.matches('br'))
    caret.setEndBefore(target.lastChild)
  caret.collapse(!end)
  return caret
}

// Submit and Tab can move directly into prose. A neighboring atom
// needs no gap paragraph, even when the document ends with it.
export function besideBlock(node: Element, left = false) {
  const neighbor = left ? node.previousElementSibling : node.nextElementSibling
  if (neighbor?.matches(textBlocks)) return textEdge(neighbor, left)
  if (node.matches(caretBlocks)) return blockEdge(node, left ? 'before' : 'after')
  if (node.matches('hr,[data-fo-block]')) {
    const p = emptyParagraph()
    node.after(p)
    return textEdge(p, false)
  }
  return textEdge(node, true)
}

function insertParagraphAt(range: Range) {
  const p = emptyParagraph()
  range.insertNode(p)
  range.setStart(p, 0)
  range.collapse(true)
  setRange(range)
  return p
}

// Enter always inserts a new line. At the end of a list item, plain
// Enter starts the next item and Shift+Enter stays in the current one.
export function insertBoundaryParagraph(range: Range, splitItem: boolean) {
  const boundary = blockBoundary(range)
  const selected = selectedBlock(range)
  if (!boundary && !selected) return false
  const parent = range.startContainer
  if (
    splitItem &&
    boundary?.left &&
    !boundary.left.nextSibling &&
    parent instanceof HTMLElement &&
    parent.matches('li')
  ) {
    const item = document.createElement('li')
    item.append(document.createElement('br'))
    parent.after(item)
    select(item, 'start')
  } else {
    if (selected) range.deleteContents()
    insertParagraphAt(range)
  }
  return true
}

// Typing and inline paste can continue in adjacent prose, but must
// never insert text into a neighboring code block, table or formula.
export function prepareInlineInsertion(range: Range) {
  if (selectedBlock(range)) {
    range.deleteContents()
    insertParagraphAt(range)
    return
  }
  const boundary = blockBoundary(range)
  if (!boundary) return
  const { left, right } = boundary
  const neighbor = left ? left.nextSibling : right?.previousSibling
  if (neighbor instanceof HTMLElement && neighbor.matches(paragraphSelector)) {
    const target = textEdge(neighbor, !left)
    range.setStart(target.startContainer, target.startOffset)
    range.collapse(true)
    setRange(range)
  } else {
    const p = insertParagraphAt(range)
    p.dataset.foContinuation = left ? 'after' : 'before'
  }
}

export function isEmptyParagraph(p: HTMLElement) {
  return !hasContent(p) && p.querySelectorAll('br').length <= 1
}

export function paragraphBesideBlock(root: HTMLElement, range: Range, backward: boolean) {
  if (!range.collapsed) return
  const paragraph = closest(range.startContainer, textBlocks)
  if (!paragraph || paragraph === root || paragraph.closest('.fo-math,[data-fo-block]')) return
  const block = atom(backward ? paragraph.previousSibling : paragraph.nextSibling)
  if (!block) return
  const empty = isEmptyParagraph(paragraph)
  if (!empty && arrowTarget(root, range, backward ? -1 : 1) !== block) return
  return { block, paragraph, empty }
}

// Only retract a paragraph created implicitly by typing. An explicit
// Enter is its own edit, so erasing its last character keeps the line.
export function removeEmptyContinuation(range: Range) {
  if (!range.collapsed) return
  const p = closest(range.startContainer, 'p[data-fo-continuation]')
  if (!p || !isEmptyParagraph(p)) return
  const left = p.dataset.foContinuation === 'after'
  if (!atom(left ? p.previousSibling : p.nextSibling)) return
  range.setStartBefore(p)
  p.remove()
  return true
}

export function insertBlock(
  root: HTMLElement,
  range: Range,
  node: HTMLElement | DocumentFragment,
  topLevel = false,
) {
  const parent = topLevel ? root : (listItem(root, range) ?? root)
  const last = node instanceof DocumentFragment ? node.lastChild! : node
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
    if (hasContent(rest)) last.after(rest)
    if (!hasContent(block)) block.parentNode?.removeChild(block)
  }
  if (parent !== root) wrapItemText(parent)
  if (last instanceof Element) setRange(besideBlock(last))
  else after(last)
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

// A caret can sit inside a text node, an enclosing mark or the paragraph
// itself. Stop at an atom before descending into its contents.
export function arrowTarget(root: HTMLElement, range: Range, direction: -1 | 1) {
  const left = direction < 0
  let node = range.startContainer
  let offset = range.startOffset
  while (root.contains(node)) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (offset !== (left ? 0 : node.textContent!.length)) return
    } else {
      const next: Node | undefined = node.childNodes[offset - (left ? 1 : 0)]
      if (next) {
        if (next instanceof HTMLElement) {
          if (next.hasAttribute('data-fo-block')) return
          if (next.matches('.fo-math') || next.matches(caretBlocks)) return next
          // A single placeholder break isn't another position on the line.
          if (
            !left &&
            next.matches('br') &&
            node.childNodes.length === 1 &&
            node === range.startContainer
          ) {
            offset++
            continue
          }
        }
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
// symbol. Restore that block if they explicitly delete the new empty field.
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
