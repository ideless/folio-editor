import { closest, setRange, hasContent, select } from './editing.js'
import { emptyParagraph, isBlock } from './markdown.js'

const lines = 'p,div,h1,h2,h3,h4,h5,h6,pre,li,blockquote'

// Keep bookmarks inside the text while splitting lines or moving them between
// containers. Live ranges alone collapse to the parent when a node moves.
function bookmark(range: Range, start: boolean, line: HTMLElement) {
  const point = range.cloneRange()
  point.collapse(start)
  if (!line.contains(point.startContainer)) {
    point.selectNodeContents(line)
    point.collapse(start)
  }
  const marker = document.createComment('')
  point.insertNode(marker)
  return marker
}

// Markdown soft breaks and Shift+Enter can put several lines in one paragraph.
function splitLines(block: HTMLElement, start: Comment, end: Comment) {
  const breaks: Node[] = []
  let before = -1
  let after = Infinity
  const walker = document.createTreeWalker(
    block,
    window.NodeFilter.SHOW_TEXT | window.NodeFilter.SHOW_ELEMENT | window.NodeFilter.SHOW_COMMENT,
  )
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n === start) before = breaks.length - 1
    if (n === end) after = breaks.length + 1
    if (breaks.length >= after) break
    if (closest(n, 'code,.fo-math')) continue
    if (
      n instanceof Element &&
      n.matches('br') &&
      (n.nextSibling === end ? end.nextSibling : n.nextSibling)
    )
      breaks.push(n)
    if (n.nodeType !== Node.TEXT_NODE) continue
    const text = n as Text
    const index = text.data.indexOf('\n')
    if (index < 0) continue
    const newline = text.splitText(index)
    newline.splitText(1)
    breaks.push(newline)
    walker.currentNode = newline
  }
  // Keep soft breaks outside the affected lines intact.
  const boundaries = breaks.slice(Math.max(0, before), after)
  const parts = [block]
  for (const separator of boundaries.reverse()) {
    const tail = document.createRange()
    tail.selectNodeContents(block)
    tail.setStartAfter(separator)
    const next = block.cloneNode(false) as HTMLElement
    next.append(tail.extractContents())
    separator.parentNode!.removeChild(separator)
    block.after(next)
    parts.splice(1, 0, next)
  }
  return parts
}

// Lift only the selected child out of its list or quote. The two untouched
// sides keep their own containers and ordered lists retain their numbering.
function lift(line: HTMLElement) {
  const parent = line.parentElement!
  if (line.nextSibling) {
    const rest = parent.cloneNode(false) as HTMLElement
    if (parent.matches('ol')) {
      const start = Number(parent.getAttribute('start') ?? 1)
      rest.setAttribute('start', String(start + Array.from(parent.children).indexOf(line) + 1))
    }
    while (line.nextSibling) rest.append(line.nextSibling)
    parent.after(rest)
  }
  parent.after(line)
  if (!parent.children.length) parent.remove()
}

// Run before native deletion can merge the line into a neighboring block.
// A placeholder break is empty, but multiple breaks are editable lines.
export function emptyFormattedLine(root: HTMLElement, range: Range) {
  if (!range.collapsed) return
  let line = closest(range.startContainer, lines)
  if (
    !line ||
    line === root ||
    !root.contains(line) ||
    line.closest('table,.fo-math,[data-fo-block]')
  )
    return
  if (line.matches('p,div')) {
    if (line.parentElement?.matches('li')) line = line.parentElement
    else if (!line.parentElement?.matches('blockquote')) return
  }
  if (hasContent(line) || line.querySelector('ul,ol') || line.querySelectorAll('br').length > 1)
    return
  return line
}

export function clearFormattedLine(line: HTMLElement) {
  if (line.matches('li')) lift(line)
  if (line.parentElement?.matches('blockquote')) lift(line)
  const p = emptyParagraph()
  line.replaceWith(p)
  select(p, 'start')
}

export function toggleBlock(root: HTMLElement, range: Range, tag: string) {
  const list = tag === 'ul' || tag === 'ol'
  const container = list && closest(range.commonAncestorContainer, 'ul,ol')
  const scope = container && root.contains(container) ? container : root
  let targets = Array.from(scope.querySelectorAll<HTMLElement>(lines)).filter((el) => {
    if (!range.intersectsNode(el) || el.closest('table,.fo-math,[data-fo-block]')) return false
    // Change list markers once per item, keeping all of its blocks together.
    if (list && scope.contains(el.closest('li')))
      return el.matches('li') && !scope.contains(el.parentElement!.closest('li'))
    return !Array.from(el.children).some(isBlock)
  })
  if (!targets.length) return
  // A selection ending at the start of the next paragraph excludes that line.
  const last = targets.at(-1)!
  if (targets.length > 1 && last.contains(range.endContainer)) {
    const prefix = range.cloneRange()
    prefix.setStart(last, 0)
    if (!hasContent(prefix.cloneContents())) targets.pop()
  }
  const end = range.collapsed ? null : bookmark(range, false, targets.at(-1)!)
  const start = bookmark(range, true, targets[0])
  const parts = targets.flatMap((el) =>
    el.matches('p,div') ? splitLines(el, start, end ?? start) : [el],
  )
  const first = parts.findIndex((el) => el.contains(start))
  targets = parts.slice(first, parts.findIndex((el) => el.contains(end ?? start)) + 1)
  const quote = tag === 'blockquote'
  const remove = targets.every((el) =>
    list
      ? el.closest('li')?.parentElement?.matches(tag)
      : quote
        ? el.closest(tag)
        : el.matches(tag),
  )
  let group: HTMLElement | undefined
  for (let el of targets) {
    if (el.matches('li')) {
      if (!list && tag !== 'p') {
        const p = document.createElement('p')
        p.append(...el.childNodes)
        el.append(p)
        el = p
      } else {
        lift(el)
        if (remove && Array.from(el.children).some(isBlock)) {
          el.replaceWith(...el.childNodes)
          continue
        }
      }
    }
    if (el.parentElement?.matches('blockquote') && (quote || tag === 'p')) lift(el)
    const line = document.createElement(remove || quote ? 'p' : list ? 'li' : tag)
    line.append(...el.childNodes)
    if (!hasContent(line) && !line.querySelector('br')) line.append(document.createElement('br'))
    if (!remove && (list || quote || tag === 'pre')) {
      const previous = el.previousElementSibling
      if (list && previous?.matches(tag)) group = previous as HTMLElement
      if (!group || group !== el.previousSibling) {
        group = document.createElement(tag)
        el.before(group)
      } else if (tag === 'pre') group.append('\n')
      if (tag === 'pre') group.append(...line.childNodes)
      else group.append(line)
      el.remove()
      const next = group.nextSibling
      if (
        list &&
        next instanceof HTMLElement &&
        next.matches(tag) &&
        !targets.some((target) => next.contains(target))
      ) {
        group.append(...next.childNodes)
        next.remove()
      }
    } else el.replaceWith(line)
  }
  const selected = document.createRange()
  selected.setStartBefore(start)
  if (end) selected.setEndBefore(end)
  const parents = new Set([start.parentElement, end?.parentElement])
  start.remove()
  end?.remove()
  for (const parent of parents) parent?.normalize()
  setRange(selected)
}
