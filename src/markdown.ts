import type { Nodes, PhrasingContent, BlockContent, Heading, Definition } from 'mdast'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { toMarkdown } from 'mdast-util-to-markdown'
import { mathFromMarkdown, mathToMarkdown } from 'mdast-util-math'
import { math } from 'micromark-extension-math'
import { markdownLineEnding } from 'micromark-util-character'
import type { Construct, ConstructRecord, State } from 'micromark-util-types'
import { gfmStrikethrough } from 'micromark-extension-gfm-strikethrough'
import { gfmTable } from 'micromark-extension-gfm-table'
import { gfmTableFromMarkdown, gfmTableToMarkdown } from 'mdast-util-gfm-table'
import {
  gfmStrikethroughFromMarkdown,
  gfmStrikethroughToMarkdown,
} from 'mdast-util-gfm-strikethrough'
import { renderLatex } from 'forma-input'

export function allowedUrl(url: string, image = false) {
  try {
    const protocol = new URL(url, 'https://example.org').protocol
    return (
      ['https:', 'http:'].includes(protocol) ||
      (!image && protocol === 'mailto:') ||
      (image && /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,/i.test(url))
    )
  } catch {
    return false
  }
}

export interface MarkdownOptions {
  resolveImage?: ImageResolver
  blocks?: readonly BlockExtension[]
  /** Size inline fractions like display math with 'full'. Defaults to 'compact'. */
  inlineFractions?: 'compact' | 'full'
}

export function formula(
  value: string,
  display: boolean,
  inlineFractions?: MarkdownOptions['inlineFractions'],
) {
  if (!value.trim()) value = ''
  const el = document.createElement(display ? 'div' : 'span')
  el.className = 'fo-math'
  el.dataset.latex = value
  el.contentEditable = 'false'
  el.tabIndex = 0
  el.role = 'button'
  el.title = 'Edit formula'
  el.setAttribute('aria-label', 'Edit formula ' + value)
  try {
    const math = renderLatex(value, display, inlineFractions)
    // Forma edits matching \left…\right delimiters as ordinary brackets.
    // Use the same spacing in the preview, including on scripted pairs.
    for (const pair of math.querySelectorAll('.fm-inner[data-pair]')) {
      const signs = pair.firstElementChild!.textContent + pair.lastElementChild!.textContent
      if (!['()', '[]', '{}', '⟨⟩', '⌊⌋', '⌈⌉'].includes(signs)) continue
      pair.classList.remove('fm-inner')
      const base = pair.parentElement?.localName === 'mpadded' ? pair.parentElement : pair
      const parent = base.parentElement
      if (parent?.matches('msub, msup, msubsup')) parent.classList.remove('fm-inner')
    }
    el.append(math)
  } catch {
    el.textContent = value
    el.classList.add('fo-invalid')
  }
  return el
}

export type ImageResolver = (url: string) => string

export interface BlockExtension {
  /** The first expression matching the entire line wins. */
  match: RegExp
  /** Return a fresh element. Folio may call this again when restoring history. */
  render(match: RegExpExecArray): HTMLElement
  /** Atomic blocks are always non-editable in Write mode. */
  editable?: false
  /** Set false to reject Write-mode edits that remove this block. Defaults to true. */
  deletable?: boolean
}

type BlockMatch = { extension: BlockExtension; match: RegExpExecArray }
function matchBlock(line: string, extensions: readonly BlockExtension[]): BlockMatch | undefined {
  for (const extension of extensions) {
    const re = extension.match
    const match = (re.global || re.sticky ? new RegExp(re) : re).exec(line)
    if (match && match[0] === line) return { extension, match }
  }
}

function renderBlock({ extension, match }: BlockMatch) {
  const source = match[0]
  const el = extension.render(match)
  el.dataset.foBlock = source
  el.toggleAttribute('data-fo-protected', extension.deletable === false)
  el.setAttribute('contenteditable', 'false')
  return el
}

export function customBlock(line: string, extensions: readonly BlockExtension[]) {
  const entry = matchBlock(line, extensions)
  return entry && renderBlock(entry)
}

// Let micromark decide where a flow block may start. In particular it never
// calls this tokenizer for lines consumed by a code fence or display math.
function blockSyntax(source: string, extensions: readonly BlockExtension[]) {
  const matches = new Map<number, BlockMatch>()
  const flow: ConstructRecord = {}
  const block: Construct = {
    tokenize(effects, ok, nok) {
      const { line, column } = this.now()
      const entry = matches.get(line)
      if (!entry || column !== entry.match[0].search(/\S/) + 1) return nok
      // mdast's raw flow token is a single, unescaped literal. No HTML is executed.
      effects.enter('htmlFlow')
      effects.enter('htmlFlowData')
      const consume: State = (code) => {
        if (code === null || markdownLineEnding(code)) {
          effects.exit('htmlFlowData')
          effects.exit('htmlFlow')
          return ok(code)
        }
        effects.consume(code)
        return consume
      }
      return consume
    },
  }
  source.split(/\r\n?|\n/).forEach((line, index) => {
    if (!line.trim()) return
    const entry = matchBlock(line, extensions)
    if (entry) {
      matches.set(index + 1, entry)
      flow[line.trimStart().charCodeAt(0)] = block
    }
  })
  return { flow, matches }
}

export function ensureBlockGaps(root: HTMLElement | DocumentFragment) {
  for (const block of root.querySelectorAll('[data-fo-block]')) {
    const next = block.nextSibling
    if (!next || (next instanceof Element && next.hasAttribute('data-fo-block')))
      block.after(emptyParagraph())
  }
}

// DOM snapshots clone attributes, but not listeners installed by render().
export function restoreBlocks(root: HTMLElement, extensions: readonly BlockExtension[]) {
  for (const el of root.querySelectorAll<HTMLElement>('[data-fo-block]')) {
    const block = customBlock(el.dataset.foBlock!, extensions)
    if (block) el.replaceWith(block)
  }
}

// Only create known elements. Even raw HTML in the source becomes literal text.
export function parse(
  source: string,
  { resolveImage, blocks: extensions, inlineFractions }: MarkdownOptions = {},
) {
  const custom = extensions?.length ? blockSyntax(source, extensions) : undefined
  const syntax = [math(), gfmStrikethrough({ singleTilde: false }), gfmTable()]
  const options = {
    extensions: syntax,
    mdastExtensions: [mathFromMarkdown(), gfmStrikethroughFromMarkdown(), gfmTableFromMarkdown()],
  }
  if (custom?.matches.size) {
    // Flow runs before inline parsing. Check for existing multiline spans
    // before letting a new directive interrupt a paragraph inside one.
    if (/[`$~]/.test(source)) {
      // A standalone HTML comment would itself interrupt a multiline span.
      // Probe without HTML blocks so the enclosing delimiters get priority.
      const noHtmlFlow = { disable: { null: ['htmlFlow'] } }
      let commentInSpan = false
      const excludeSpans = (node: Nodes) => {
        if (
          node.position &&
          (node.type === 'code' ||
            node.type === 'math' ||
            node.type === 'inlineCode' ||
            node.type === 'inlineMath')
        ) {
          const { start, end } = node.position
          const inline = node.type === 'inlineCode' || node.type === 'inlineMath'
          const first = inline ? start.line + 1 : start.line
          const last = inline ? end.line - 1 : end.line
          for (let line = first; line <= last; line++) {
            if (inline && custom.matches.get(line)?.match[0].trimStart().startsWith('<'))
              commentInSpan = true
            custom.matches.delete(line)
          }
        } else if ('children' in node) node.children.forEach(excludeSpans)
      }
      excludeSpans(fromMarkdown(source, { ...options, extensions: [...syntax, noHtmlFlow] }))
      if (commentInSpan) syntax.push(noHtmlFlow)
    }
    syntax.push({ flow: custom.flow })
  }
  const tree = fromMarkdown(source, options)
  const definitions = new Map<string, Definition>()
  for (const item of tree.children)
    if (item.type === 'definition') definitions.set(item.identifier, item)
  function render(node: Nodes): Node {
    const tag = (name: string) => {
      const el = document.createElement(name)
      if ('children' in node) el.append(...node.children.map(render))
      if (!el.hasChildNodes() && el.matches('li,blockquote,h1,h2,h3,h4,h5,h6'))
        el.append(document.createElement('br'))
      return el
    }
    switch (node.type) {
      case 'paragraph': {
        // A standalone $$x$$ line can share a Markdown paragraph with the
        // surrounding prose, especially on indented list continuation lines.
        const display = node.children.map((child, i, children) => {
          if (child.type !== 'inlineMath' || !source.startsWith('$$', child.position?.start.offset))
            return false
          const prev = children[i - 1]
          const next = children[i + 1]
          return (
            (!prev ||
              prev.type === 'break' ||
              (prev.type === 'text' && /[\r\n]$/.test(prev.value))) &&
            (!next || next.type === 'break' || (next.type === 'text' && /^[\r\n]/.test(next.value)))
          )
        })
        if (!display.includes(true)) return tag('p')
        const parts = document.createDocumentFragment()
        let p = document.createElement('p')
        for (const [i, child] of node.children.entries()) {
          if (display[i] && child.type === 'inlineMath') {
            if (p.hasChildNodes()) parts.append(p)
            parts.append(formula(child.value, true))
            p = document.createElement('p')
          } else if (child.type === 'text') {
            let text = child.value
            if (display[i - 1]) text = text.replace(/^(\r\n?|\n)/, '')
            if (display[i + 1]) text = text.replace(/(\r\n?|\n)$/, '')
            if (text) p.append(text)
          } else if (child.type !== 'break' || !(display[i - 1] || display[i + 1]))
            p.append(render(child))
        }
        if (p.hasChildNodes()) parts.append(p)
        return parts
      }
      case 'heading':
        return tag('h' + node.depth)
      case 'strong':
        return tag('strong')
      case 'emphasis':
        return tag('em')
      case 'delete':
        return tag('s')
      case 'blockquote':
        return tag('blockquote')
      case 'list': {
        const el = tag(node.ordered ? 'ol' : 'ul')
        if (node.ordered && node.start != null && node.start !== 1)
          el.setAttribute('start', String(node.start))
        return el
      }
      case 'listItem': {
        const li = tag('li')
        if (li.childElementCount === 1 && li.firstElementChild?.matches('p'))
          li.replaceChildren(...li.firstElementChild.childNodes)
        return li
      }
      case 'table': {
        const table = createTable(node.children[0].children.length, node.children.length - 1)
        node.children.forEach((row, i) => {
          Array.from(table.rows[i].cells).forEach((cell, j) => {
            const alignment = node.align?.[j]
            if (alignment) cell.style.textAlign = alignment
            const children = row.children[j]?.children
            if (children?.length) cell.replaceChildren(...children.map(render))
          })
        })
        return table
      }
      case 'thematicBreak':
        return tag('hr')
      case 'break':
        return tag('br')
      case 'code':
      case 'inlineCode': {
        const el = tag(node.type === 'code' ? 'pre' : 'code')
        if (node.type === 'code' && node.lang) el.dataset.lang = node.lang
        el.textContent = node.value
        if (node.type === 'code' && !node.value) el.append(document.createElement('br'))
        return el
      }
      case 'inlineMath':
        return formula(node.value, false, inlineFractions)
      case 'math':
        return formula(node.value, true)
      case 'imageReference':
      case 'image':
      case 'linkReference':
      case 'link': {
        const target = 'identifier' in node ? definitions.get(node.identifier) : node
        const url = target?.url ?? ''
        const isImage = 'alt' in node
        const el = tag(isImage ? 'img' : 'a')
        if (isImage) el.setAttribute('alt', node.alt ?? '')
        if (target?.title) el.title = target.title
        el.dataset.url = url
        const resolved = isImage && resolveImage ? resolveImage(url) : url
        if (allowedUrl(resolved, isImage)) el.setAttribute(isImage ? 'src' : 'href', resolved)
        return el
      }
      case 'definition':
        return document.createDocumentFragment()
      default:
        return document.createTextNode('value' in node ? node.value : '')
    }
  }
  const fragment = document.createDocumentFragment()
  for (const node of tree.children) {
    const entry =
      node.type === 'html' && node.position && custom?.matches.get(node.position.start.line)
    fragment.append(entry ? renderBlock(entry) : render(node))
  }
  if (custom) ensureBlockGaps(fragment)
  if (!fragment.lastChild || fragment.lastElementChild?.matches('hr'))
    fragment.append(emptyParagraph())
  return fragment
}

export function createTable(columns = 3, bodyRows = 2) {
  const table = document.createElement('table')
  const header = table.createTHead().insertRow()
  table.createTBody()
  for (let i = 0; i < columns; i++) {
    const cell = document.createElement('th')
    cell.scope = 'col'
    cell.append(document.createElement('br'))
    header.append(cell)
  }
  for (let i = 0; i < bodyRows; i++) addTableRow(table, i)
  return table
}

export function addTableRow(table: HTMLTableElement, index: number) {
  const row = table.tBodies[0].insertRow(index)
  for (const header of table.rows[0].cells) {
    const cell = row.insertCell()
    cell.style.textAlign = header.style.textAlign
    cell.append(document.createElement('br'))
  }
  return row
}

export function emptyParagraph() {
  const p = document.createElement('p')
  p.append(document.createElement('br'))
  return p
}

export const clean = (text: string) => text.replaceAll('\u200b', '').replaceAll('\u00a0', ' ')

function inline(node: Node): PhrasingContent[] {
  if (node.nodeType === Node.TEXT_NODE) return [{ type: 'text', value: clean(node.textContent!) }]
  if (!(node instanceof HTMLElement)) return []
  // A space keeps empty inline delimiters separate. Bare $$ starts a display block.
  if (node.dataset.latex != null) return [{ type: 'inlineMath', value: node.dataset.latex || ' ' }]
  const children = Array.from(node.childNodes).flatMap(inline)
  const url = node.dataset.url ?? node.getAttribute('href') ?? node.getAttribute('src') ?? ''
  switch (node.tagName) {
    case 'BR':
      return node.nextSibling ? [{ type: 'break' }] : []
    case 'IMG':
      return [{ type: 'image', url, alt: node.getAttribute('alt'), title: node.title }]
    case 'A':
      return [{ type: 'link', url, children, title: node.title }]
    case 'CODE':
      return [{ type: 'inlineCode', value: clean(node.textContent) }]
    case 'B':
    case 'STRONG':
      return [{ type: 'strong', children }]
    case 'I':
    case 'EM':
      return [{ type: 'emphasis', children }]
    case 'S':
    case 'STRIKE':
    case 'DEL':
      return [{ type: 'delete', children }]
    default:
      return children
  }
}

export function isBlock(node: Node): node is HTMLElement {
  return (
    node instanceof HTMLElement &&
    node.matches('h1,h2,h3,h4,h5,h6,p,div,ul,ol,blockquote,pre,hr,table,[data-fo-block]')
  )
}

// Native editing can leave bare text between blocks, particularly inside list items.
function blocks(parent: Node): BlockContent[] {
  const result: BlockContent[] = []
  let pending: PhrasingContent[] = []
  function flush() {
    if (pending.length) result.push({ type: 'paragraph', children: pending })
    pending = []
  }
  for (const node of parent.childNodes) {
    if (!isBlock(node)) {
      pending.push(...inline(node))
      continue
    }
    flush()
    if (node.dataset.foBlock != null) {
      result.push({ type: 'html', value: node.dataset.foBlock })
    } else if (node.dataset.latex != null) {
      result.push({ type: 'math', value: node.dataset.latex })
    } else if (node.matches('h1,h2,h3,h4,h5,h6'))
      result.push({
        type: 'heading',
        depth: Number(node.tagName[1]) as Heading['depth'],
        children: inline(node),
      })
    else if (node.matches('hr')) result.push({ type: 'thematicBreak' })
    else if (node instanceof window.HTMLTableElement && node.rows.length)
      result.push({
        type: 'table',
        align: Array.from(node.rows[0].cells, (cell) => {
          const align = cell.style.textAlign
          return align === 'left' || align === 'center' || align === 'right' ? align : null
        }),
        children: Array.from(node.rows, (row) => ({
          type: 'tableRow',
          children: Array.from(row.cells, (cell) => ({
            type: 'tableCell',
            children: inline(cell),
          })),
        })),
      })
    else if (node.matches('pre'))
      result.push({ type: 'code', lang: node.dataset.lang, value: clean(node.textContent) })
    else if (node.matches('blockquote')) result.push({ type: 'blockquote', children: blocks(node) })
    else if (node.matches('ul,ol'))
      result.push({
        type: 'list',
        ordered: node.matches('ol'),
        start: Number(node.getAttribute('start') ?? 1),
        spread: false,
        children: Array.from(node.children).map((li) => ({
          type: 'listItem',
          spread: false,
          children: blocks(li),
        })),
      })
    else result.push(...blocks(node))
  }
  flush()
  return result
}

export function serialize(parent: Node) {
  const children = blocks(parent)
  const markdown = toMarkdown(
    { type: 'root', children },
    {
      bullet: '-',
      rule: '-',
      listItemIndent: 'one',
      // Without a blank line, GFM consumes the next paragraph as a table row.
      join: [(left) => (left.type === 'table' ? 1 : undefined)],
      extensions: [mathToMarkdown(), gfmStrikethroughToMarkdown(), gfmTableToMarkdown()],
    },
  )
  // A final marker can end in significant spaces, even before an empty paragraph.
  return children.some((child) => child.type === 'html')
    ? markdown.replace(/\n+$/, '')
    : markdown.trimEnd()
}
