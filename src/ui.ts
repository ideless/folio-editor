import {
  createElement,
  type IconNode,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Heading5,
  Heading6,
  Pilcrow,
  Bold,
  Italic,
  Strikethrough,
  Code,
  Link,
  List,
  ListOrdered,
  TextQuote,
  Minus,
  Sigma,
  SquareFunction,
  SquareCode,
  Undo2,
  Redo2,
  Type,
  Table,
  Trash2,
  Unlink,
  Check,
} from 'lucide'
import { allowedUrl } from './markdown.js'

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, name = '', text = '') {
  const e = document.createElement(tag)
  e.className = name
  e.textContent = text
  return e
}
export function icon(shape: IconNode) {
  return createElement(shape, {
    width: 18,
    height: 18,
    'stroke-width': 1.85,
    'aria-hidden': 'true',
  })
}
export function button(label: string, action: () => void, shape?: IconNode, text = '') {
  const b = element('button', 'fo-button')
  b.type = 'button'
  b.title = label
  b.setAttribute('aria-label', label)
  if (shape) b.append(icon(shape))
  if (text) b.append(text)
  b.onmousedown = (e) => e.preventDefault()
  b.onclick = action
  return b
}
// Place the plus on the side where the new row or column will appear.
function tableIcon(axis: 'row' | 'column', action: 'before' | 'after' | 'delete'): IconNode {
  const row = axis === 'row'
  const offset = action === 'before' ? 13 : 3
  const sign = action === 'before' ? 6 : 18
  const x = row ? 12 : sign
  const y = row ? sign : 12
  const mark = `M${x - 3} ${y}h6` + (action === 'delete' ? '' : `M${x} ${y - 3}v6`)
  const cells = row
    ? { x: 2, y: offset, width: 20, height: 8 }
    : { x: offset, y: 2, width: 8, height: 20 }
  const lines = row ? `M9 ${offset}v8M15 ${offset}v8` : `M${offset} 9h8M${offset} 15h8`
  return [
    ['rect', { ...cells, rx: 1.5 }],
    ['path', { d: lines + mark }],
  ]
}

export const commands = {
  paragraph: ['Paragraph', Pilcrow, 'text normal'],
  h1: ['Heading 1', Heading1, 'title h1'],
  h2: ['Heading 2', Heading2, 'subtitle h2'],
  h3: ['Heading 3', Heading3, 'h3'],
  h4: ['Heading 4', Heading4, 'h4'],
  h5: ['Heading 5', Heading5, 'h5'],
  h6: ['Heading 6', Heading6, 'h6'],
  'inline-math': ['Inline math', Sigma, 'inline math'],
  'math-container': ['Math container', SquareFunction, 'block display'],
  bulletList: ['Bullet list', List, 'ul unordered'],
  orderedList: ['Numbered list', ListOrdered, 'ol ordered'],
  quote: ['Quote', TextQuote, 'blockquote'],
  codeBlock: ['Code block', SquareCode, 'pre'],
  table: ['Table', Table, 'grid'],
  addRowAbove: ['Add row above', tableIcon('row', 'before'), ''],
  addRow: ['Add row below', tableIcon('row', 'after'), ''],
  addColumnLeft: ['Add column left', tableIcon('column', 'before'), ''],
  addColumn: ['Add column right', tableIcon('column', 'after'), ''],
  deleteRow: ['Delete row', tableIcon('row', 'delete'), ''],
  deleteColumn: ['Delete column', tableIcon('column', 'delete'), ''],
  deleteTable: ['Delete table', Trash2, ''],
  divider: ['Divider', Minus, 'horizontal rule'],
  link: ['Link', Link, 'url'],
  bold: ['Bold', Bold, 'strong'],
  italic: ['Italic', Italic, 'emphasis'],
  strike: ['Strikethrough', Strikethrough, 'delete'],
  code: ['Inline code', Code, 'code'],
  undo: ['Undo', Undo2, ''],
  redo: ['Redo', Redo2, ''],
} satisfies Record<string, [string, IconNode, string]>
export type Command = keyof typeof commands
export const headings: Command[] = ['paragraph', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']
export const equations: Command[] = ['inline-math', 'math-container']

export const tableActions: Command[] = [
  'addRow',
  'addRowAbove',
  'deleteRow',
  'addColumn',
  'addColumnLeft',
  'deleteColumn',
  'deleteTable',
]

export function available(key: Command, cell?: HTMLElement | null) {
  if (!cell) return !tableActions.includes(key)
  if (key === 'deleteRow' || key === 'addRowAbove') return !cell.matches('th')
  return (
    !headings.includes(key) &&
    !['bulletList', 'orderedList', 'quote', 'codeBlock', 'divider', 'math-container'].includes(key)
  )
}

// Only document commands belong here. Forma owns symbol search inside math.
export function suggestions(query: string, cell?: HTMLElement | null): Command[] {
  const q = query.toLowerCase()
  const keys = (Object.keys(commands) as Command[]).filter((key) => {
    const [name, , aliases] = commands[key]
    return (
      !['undo', 'redo'].includes(key) &&
      available(key, cell) &&
      (key + ' ' + name + ' ' + aliases).toLowerCase().includes(q)
    )
  })
  if (!q) {
    const first = cell ? tableActions : equations
    return [
      ...first.filter((key) => keys.includes(key)),
      ...keys.filter((key) => !first.includes(key)),
    ]
  }
  const rank = (key: Command) =>
    key.toLowerCase() === q ? 2 : Number(key.toLowerCase().startsWith(q))
  return keys.sort((a, b) => rank(b) - rank(a))
}

type Choose = (command: Command) => void
type Anchor = Range | Element

export function positionCommandMenu(menu: HTMLElement, anchor: Anchor, minHeight: number) {
  const editor = menu.closest('.fo-editor')!.getBoundingClientRect()
  const rect = anchor.getBoundingClientRect()
  const left = Math.max(0, editor.left) + 8
  const right = Math.min(document.documentElement.clientWidth, editor.right) - 8
  const top = Math.max(0, editor.top) + 6
  const bottom = Math.min(window.innerHeight, editor.bottom) - 6
  // The formula caret can sit several pixels inside the surrounding text line.
  const gap = 9
  const above = rect.top - gap - top
  const below = bottom - rect.bottom - gap

  // Keep at least one result usable, even if a large selection spans the editor.
  const room = Math.max(0, Math.floor(Math.min(bottom - top, Math.max(above, below, minHeight))))
  menu.style.maxWidth = Math.max(0, right - left) + 'px'
  menu.style.setProperty('--fo-menu-height', room + 'px')
  menu.classList.toggle('fo-compact', room < 175)

  // A transformed host can make fixed offsets relative to itself.
  menu.style.removeProperty('--fo-menu-inset')
  const origin = menu.getBoundingClientRect()
  const { width, height } = origin
  const x = Math.max(left, Math.min(rect.left, right - width))
  const y = below < height && above > below ? rect.top - gap - height : rect.bottom + gap
  const clampedY = Math.max(top, Math.min(y, bottom - height))
  menu.style.setProperty(
    '--fo-menu-inset',
    `${clampedY - origin.top}px auto auto ${x - origin.left}px`,
  )
}

function positionPopup(menu: HTMLElement, anchor: DOMRect) {
  menu.style.left =
    Math.max(8, Math.min(window.innerWidth - menu.offsetWidth - 8, anchor.left)) + 'px'
  const top =
    anchor.bottom + 7 + menu.offsetHeight > window.innerHeight &&
    anchor.top > window.innerHeight - anchor.bottom
      ? anchor.top - menu.offsetHeight - 7
      : anchor.bottom + 7
  menu.style.top = Math.max(6, Math.min(top, innerHeight - menu.offsetHeight - 6)) + 'px'
}

export class CommandMenu {
  readonly root = element('div', 'fo-popover')
  private index = 0
  private choices: HTMLButtonElement[] = []
  private anchor?: Anchor
  private filter?: { query: string; choose: Choose; cell?: HTMLElement | null }
  private size = new ResizeObserver(() => this.position())
  constructor() {
    this.root.hidden = true
    this.root.role = 'menu'
  }
  close() {
    this.size.disconnect()
    this.anchor = undefined
    this.filter = undefined
    this.root.hidden = true
    this.root.replaceChildren()
    this.choices = []
  }
  position() {
    if (this.anchor) positionCommandMenu(this.root, this.anchor, 90)
  }
  // While text is selected, collect the query in the popup and leave the
  // editable DOM and native selection intact until a command is chosen.
  forSelection(anchor: Anchor, choose: Choose, cell?: HTMLElement | null, query = '') {
    this.filter = { choose, query, cell }
    this.render(suggestions(query, cell), anchor, choose, query)
  }
  open(items: Command[], anchor: Anchor, choose: Choose) {
    this.filter = undefined
    if (!items.length) return this.close()
    this.render(items, anchor, choose)
  }
  private render(items: Command[], anchor: Anchor, choose: Choose, query?: string) {
    this.choices = items.map((key, i) => {
      const [label, shape] = commands[key]
      const el = button(label, () => choose(key), shape, label)
      el.role = 'menuitem'
      el.onmousemove = () => this.select(i)
      return el
    })
    const menu = this.root
    menu.replaceChildren(...this.choices)
    if (query !== undefined) {
      menu.prepend(element('div', 'fo-query', '\\' + query))
      if (!items.length) menu.append(element('div', 'fo-no-match', 'No matching commands'))
    }
    menu.hidden = false
    menu.scrollTop = 0
    this.anchor = anchor
    this.position()
    this.size.observe(menu.parentElement!)
    if (items.length) this.select(0)
  }
  private select(i: number) {
    this.choices[this.index]?.classList.remove('fo-current')
    this.index = (i + this.choices.length) % this.choices.length
    this.choices[this.index].classList.add('fo-current')
  }
  filterInput(text: string) {
    const filter = this.filter
    if (!filter) return false
    if (text === ' ') {
      this.choices[this.index]?.click()
      return true
    }
    if (text === 'Backspace' && !filter.query) this.close()
    else
      this.forSelection(
        this.anchor!,
        filter.choose,
        filter.cell,
        text === 'Backspace' ? filter.query.slice(0, -1) : filter.query + text,
      )
    return true
  }
  handle(e: KeyboardEvent, allowSpace = false) {
    if (this.root.hidden) return false
    if (e.key === 'Escape') this.close()
    else if (
      !e.ctrlKey &&
      !e.metaKey &&
      (e.key === 'Backspace' || e.key.length === 1) &&
      this.filterInput(e.key)
    ) {
      e.preventDefault()
      return true
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (this.choices.length) {
        this.select(this.index + (e.key === 'ArrowDown' ? 1 : -1))
        this.choices[this.index].scrollIntoView({ block: 'nearest' })
      }
    } else if (e.key === 'Enter' || e.key === 'Tab' || (allowSpace && e.key === ' '))
      this.choices[this.index]?.click()
    else return false
    e.preventDefault()
    return true
  }
}

export class LinkPopup {
  readonly root = element('div', 'fo-link-popup')
  private anchor?: Range

  constructor() {
    this.root.hidden = true
    this.root.role = 'group'
  }

  close() {
    this.anchor = undefined
    this.root.hidden = true
    this.root.replaceChildren()
    this.root.onkeydown = null
  }

  position() {
    if (!this.anchor) return
    const rect = this.anchor.getBoundingClientRect()
    const node = this.anchor.startContainer
    const parent = node instanceof Element ? node : node.parentElement
    positionPopup(this.root, rect.height || !parent ? rect : parent.getBoundingClientRect())
  }

  open(
    anchor: Range,
    label: string,
    url: string | undefined,
    restore: () => void,
    apply: (text: string, url: string) => void,
  ) {
    const popup = this.root
    const error = element('div', 'fo-error')
    error.role = 'alert'
    const cancel = () => {
      this.close()
      restore()
    }
    const field = (name: string, shape: IconNode, value: string, placeholder: string) => {
      const wrapper = element('div', 'fo-link-field')
      const el = element('input')
      el.setAttribute('aria-label', name)
      el.value = value
      el.placeholder = placeholder
      wrapper.append(icon(shape), el)
      return { wrapper, input: el }
    }
    const { wrapper: textField, input: text } = field('Text', Type, label, 'Link text')
    const { wrapper: urlField, input: href } = field('URL', Link, url ?? '', 'https://')
    href.inputMode = 'url'
    href.spellcheck = false
    const save = () => {
      const value = href.value.trim()
      if (!value || !allowedUrl(value)) {
        error.textContent = 'Enter an HTTP, HTTPS, mailto or relative URL.'
        href.focus()
        this.position()
        return
      }
      cancel()
      apply(text.value || value, value)
    }
    const row = element('div', 'fo-link-actions')
    const submit = button('Apply', save, Check, 'Apply')
    submit.classList.add('fo-action')
    if (url !== undefined) {
      const remove = button(
        'Remove link',
        () => {
          cancel()
          apply(text.value, '')
        },
        Unlink,
        'Remove link',
      )
      remove.classList.add('fo-link-remove')
      row.append(remove)
    }
    row.append(button('Cancel', cancel, undefined, 'Cancel'), submit)
    popup.setAttribute('aria-label', url === undefined ? 'Insert link' : 'Edit link')
    popup.replaceChildren(textField, urlField, error, row)
    popup.onkeydown = (e) => {
      if (e.defaultPrevented || e.isComposing) return
      if (e.key === 'Escape') cancel()
      else if (e.key === 'Enter' && !(e.target instanceof HTMLButtonElement)) save()
      else return
      e.preventDefault()
    }
    this.anchor = anchor
    popup.hidden = false
    this.position()
    href.focus({ preventScroll: true })
    href.select()
  }
}
