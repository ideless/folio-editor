import { toggleBlock, emptyFormattedLine, clearFormattedLine } from './blocks.js'
import { tableCell, editTable, enterTable, navigateTable, crossesTable } from './tables.js'
import { MathSession, type MathExit } from './math.js'
import { ChevronDown, PenLine, FileCode2 } from 'lucide'
import {
  parse,
  createTable,
  serialize,
  formula,
  emptyParagraph,
  clean,
  ensureBlockGaps,
  restoreBlocks,
  customBlock,
  type MarkdownOptions,
  type BlockExtension,
} from './markdown.js'
import {
  closest,
  hasContent,
  setRange,
  select,
  after,
  insertInline,
  insertBlock,
  besideBlock,
  caretBlocks,
  atTextEdge,
  textEdge,
  textBlocks,
  blockAtEdge,
  blockEdge,
  blockBoundary,
  selectedBlock,
  isEmptyParagraph,
  paragraphBesideBlock,
  insertBoundaryParagraph,
  prepareInlineInsertion,
  removeEmptyContinuation,
  insertDraft,
  toggleCode,
  completeMarkup,
  arrowTarget,
  adjacentBlock,
  intersectsBlock,
  History,
} from './editing.js'
import {
  button,
  icon,
  element,
  commands,
  headings,
  suggestions,
  equations,
  CommandMenu,
  LinkPopup,
  tableActions,
  available,
  type Command as DocumentCommand,
} from './ui.js'

// Accept the original programmatic names for existing integrations.
export type Command = DocumentCommand | 'formula' | 'displayFormula'
export type { BlockExtension }
export interface EditorOptions extends MarkdownOptions {
  value?: string
  toolbar?: boolean
  label?: string
  placeholder?: string
  onChange?: (markdown: string) => void
}
const native = {
  bold: 'bold',
  italic: 'italic',
  strike: 'strikeThrough',
}
const selectors = {
  bold: 'b,strong',
  italic: 'i,em',
  strike: 'strike,s,del',
  bulletList: 'ul',
  orderedList: 'ol',
  quote: 'blockquote',
  code: 'code',
  codeBlock: 'pre',
}
const blockSelector = 'p,div,h1,h2,h3,h4,h5,h6,pre,li,blockquote'

function linkAt(range: Range) {
  const { startContainer, startOffset, endContainer, endOffset, collapsed } = range
  const link = closest(startContainer, 'a')
  if (link) return link
  // Selecting the entire link or leaving the caret after Apply puts the range on its parent.
  if (startContainer !== endContainer || (!collapsed && endOffset !== startOffset + 1)) return
  const node = startContainer.childNodes[collapsed ? startOffset - 1 : startOffset]
  if (node instanceof HTMLElement && node.matches('a')) return node
}

function blockTag(key: DocumentCommand) {
  if (key === 'paragraph') return 'p'
  if (headings.includes(key)) return key
  if (key === 'quote' || key === 'codeBlock' || key === 'bulletList' || key === 'orderedList')
    return selectors[key]
}

const shortcuts: Record<string, DocumentCommand> = {
  b: 'bold',
  i: 'italic',
  'shift+x': 'strike',
  k: 'link',
  e: 'code',
  m: 'inline-math',
  'shift+m': 'math-container',
  z: 'undo',
  'shift+z': 'redo',
  y: 'redo',
  'shift+7': 'orderedList',
  'shift+8': 'bulletList',
}
const triggers: Record<string, DocumentCommand> = {
  '#': 'h1',
  '##': 'h2',
  '###': 'h3',
  '####': 'h4',
  '#####': 'h5',
  '######': 'h6',
  '-': 'bulletList',
  '*': 'bulletList',
  '1.': 'orderedList',
  '>': 'quote',
  '```': 'codeBlock',
  '---': 'divider',
}

export class MarkdownEditor {
  readonly root = element('div', 'fo-editor')
  readonly content = element('div', 'fo-content')
  private source = element('textarea', 'fo-source')
  private menu = new CommandMenu()
  private linkPopup = new LinkPopup()
  private math?: MathSession
  private history = new History(this.content)
  private events = new AbortController()
  private saved?: Range
  private markdown = ''
  private protectedBlocks: Element[] = []
  private running = false
  private styleLabel = element('span', '', 'Paragraph')
  private controls = new Map<DocumentCommand, HTMLButtonElement>()
  private writeButton = button('Write', () => this.setMode('write'), PenLine, 'Write')
  private sourceButton = button('Markdown', () => this.setMode('markdown'), FileCode2, 'Markdown')
  private tools = element('div', 'fo-tools')
  private opener?: HTMLButtonElement

  constructor(
    host: HTMLElement,
    private options: EditorOptions = {},
  ) {
    const { root, content, source, menu, linkPopup } = this
    content.contentEditable = 'true'
    content.setAttribute('role', 'textbox')
    content.setAttribute('aria-multiline', 'true')
    content.setAttribute('aria-label', options.label ?? 'Document')
    content.dataset.placeholder = options.placeholder ?? 'Start writing or type \\ for commands'
    source.setAttribute('aria-label', 'Markdown source')
    source.hidden = true
    source.spellcheck = false
    if (options.toolbar !== false) root.append(this.toolbar())
    root.append(content, source, menu.root, linkPopup.root)
    host.append(root)
    this.value = options.value ?? ''
    this.bind()
  }

  get value() {
    return this.markdown
  }
  set value(value: string) {
    this.math?.destroy()
    this.math = undefined
    this.linkPopup.close()
    this.menu.close()
    this.markdown = this.source.value = value
    this.load()
  }
  get mode() {
    return this.source.hidden ? 'write' : 'markdown'
  }
  setMode(mode: 'write' | 'markdown') {
    if (mode === this.mode) return
    this.math?.exit(1)
    this.linkPopup.close()
    this.menu.close()
    if (mode === 'markdown') this.source.value = this.markdown
    else if (this.dirtySource) this.load()
    this.source.hidden = mode === 'write'
    this.content.hidden = !this.source.hidden
    this.tools.inert = this.content.hidden
    this.update()
    this.focus()
  }
  focus() {
    if (this.math) {
      this.math.field.focus()
      return
    }
    if (this.mode === 'markdown') {
      this.source.focus()
      return
    }
    if (
      document.activeElement === this.content &&
      this.content.contains(window.getSelection()?.anchorNode ?? null)
    )
      return
    const range = this.range()
    this.content.focus({ preventScroll: true })
    setRange(range)
  }
  destroy() {
    this.events.abort()
    this.menu.close()
    this.math?.destroy()
    this.math = undefined
    this.linkPopup.close()
    this.history.clear()
    this.root.remove()
  }
  private dirtySource = false
  private renderDocument() {
    this.content.replaceChildren(parse(this.markdown, this.options))
    this.trackProtectedBlocks()
    this.saved = undefined
  }
  private trackProtectedBlocks() {
    if (this.options.blocks?.length)
      this.protectedBlocks = Array.from(
        this.content.querySelectorAll(':scope > [data-fo-protected]'),
      )
  }
  private load() {
    this.renderDocument()
    this.dirtySource = false
    this.history.clear()
    this.update()
  }
  private range() {
    const selection = window.getSelection()
    if (
      selection?.rangeCount &&
      this.content.contains(selection.getRangeAt(0).commonAncestorContainer)
    )
      return selection.getRangeAt(0).cloneRange()
    if (this.saved && this.content.contains(this.saved.commonAncestorContainer))
      return this.saved.cloneRange()
    const range = document.createRange()
    let last: Node = this.content.lastChild ?? this.content
    if (last instanceof Element && last.matches(caretBlocks)) return besideBlock(last)
    if (last instanceof Element && last.matches('ul,ol') && last.lastElementChild)
      last = last.lastElementChild
    range.selectNodeContents(last)
    if (last.lastChild instanceof Element && last.lastChild.matches('br'))
      range.setEndBefore(last.lastChild)
    range.collapse(false)
    return range
  }
  private change() {
    if (this.options.blocks?.length && this.mode === 'write') {
      ensureBlockGaps(this.content)
      this.trackProtectedBlocks()
    }
    const next = this.mode === 'write' ? serialize(this.content) : this.source.value
    if (next !== this.markdown) {
      this.markdown = next
      this.options.onChange?.(next)
      this.root.dispatchEvent(
        new CustomEvent('markdown-change', { bubbles: true, detail: { value: next } }),
      )
    }
    this.update()
  }
  private update() {
    this.writeButton.setAttribute('aria-pressed', String(this.mode === 'write'))
    this.sourceButton.setAttribute('aria-pressed', String(this.mode === 'markdown'))
    if (this.math) return
    const active = this.content.contains(window.getSelection()?.anchorNode ?? null)
    const range = active ? this.range() : undefined
    if (range) this.saved = range
    const boundary = range && blockBoundary(range)
    const block = boundary?.left ?? boundary?.right
    const previous = this.content.querySelector('[data-fo-caret]')
    if (previous !== block) previous?.removeAttribute('data-fo-caret')
    if (block) block.dataset.foCaret = boundary?.left ? 'after' : 'before'
    const node = range?.startContainer ?? this.content
    const heading = closest(node, 'h1,h2,h3,h4,h5,h6')
    const cell = this.mode === 'write' ? tableCell(node) : null
    if (this.styleLabel.parentElement) this.styleLabel.parentElement.hidden = !!cell
    this.styleLabel.textContent = heading ? 'Heading ' + heading.tagName[1] : 'Paragraph'
    for (const [key, b] of this.controls) {
      b.disabled = !available(key, cell)
      if (blockTag(key) || key === 'divider') b.hidden = !!cell
      if (key === 'undo') b.disabled = !this.history.canUndo
      else if (key === 'redo') b.disabled = !this.history.canRedo
      else if (key === 'link') b.setAttribute('aria-pressed', String(!!range && !!linkAt(range)))
      else if (key in selectors) {
        const pressed =
          active &&
          (key in native
            ? document.queryCommandState(native[key as keyof typeof native])
            : !!closest(node, selectors[key as keyof typeof selectors]))
        b.setAttribute('aria-pressed', String(pressed))
      }
    }
  }

  private toolbar() {
    const bar = element('div', 'fo-bar')
    const tools = this.tools
    tools.role = 'toolbar'
    tools.setAttribute('aria-label', 'Formatting')
    const add = (...items: DocumentCommand[]) => {
      for (const key of items) {
        const [name, shape] = commands[key]
        const btn = button(name, () => this.execute(key), shape)
        btn.dataset.command = key
        this.controls.set(key, btn)
        tools.append(btn)
      }
    }
    const divider = () => tools.append(element('span', 'fo-separator'))
    const dropdown = (label: string, items: DocumentCommand[]) => {
      const btn = button(label, () => {
        if (this.opener === btn && !this.menu.root.hidden) {
          this.menu.close()
          return
        }
        this.opener = btn
        const cell = tableCell(this.range().startContainer)
        const choices = items.filter((item) => available(item, cell))
        this.menu.open(choices, btn, (key) => this.execute(key))
      })
      btn.setAttribute('aria-haspopup', 'menu')
      btn.classList.add('fo-dropdown')
      tools.append(btn)
      return btn
    }
    add('undo', 'redo')
    divider()
    dropdown('Text style', headings).append(this.styleLabel, icon(ChevronDown))
    divider()
    add('bold', 'italic', 'strike', 'code', 'link')
    divider()
    add('bulletList', 'orderedList', 'quote', 'codeBlock', 'divider')
    divider()
    dropdown('Insert formula', equations).append(
      icon(commands['inline-math'][1]),
      'Formula',
      icon(ChevronDown),
    )
    const modes = element('div', 'fo-switch')
    modes.append(this.writeButton, this.sourceButton)
    bar.append(tools, modes)
    return bar
  }

  private edit(action: (range: Range) => void) {
    this.focus()
    const range = this.range()
    if (this.options.blocks?.length && intersectsBlock(this.content, range, true)) return
    this.history.record(range)
    this.running = true
    try {
      action(range)
    } finally {
      this.running = false
      this.change()
    }
  }

  /** Run a toolbar or backslash command at the current (or last active) selection. */
  execute(key: Command) {
    if (key === 'formula') key = 'inline-math'
    if (key === 'displayFormula') key = 'math-container'
    if (this.mode === 'markdown') this.setMode('write')
    this.math?.exit(1)
    this.menu.close()
    this.linkPopup.close()
    this.focus()
    if (key === 'undo' || key === 'redo') {
      if (this.history.move(this.range(), key === 'redo') && this.options.blocks?.length)
        restoreBlocks(this.content, this.options.blocks)
      this.change()
      return
    }
    const selection = this.range()
    if (this.options.blocks?.length && intersectsBlock(this.content, selection)) return
    const cell = tableCell(selection.startContainer)
    if (crossesTable(selection) || !available(key, cell)) return
    if (key === 'table' && cell) {
      this.opener = undefined
      const items = tableActions.filter((item) => available(item, cell))
      this.menu.open(items, cell, (action) => this.execute(action))
      return
    }
    if (tableActions.includes(key)) {
      if (cell) this.edit(() => editTable(cell, key))
      return
    }
    if (equations.includes(key)) this.openFormula(key === 'math-container')
    else if (key === 'link') this.openLink()
    else
      this.edit((range) => {
        if (key in native) document.execCommand(native[key as keyof typeof native])
        else if (key === 'code') toggleCode(range)
        else if (key === 'divider') insertBlock(this.content, range, element('hr'))
        else if (key === 'table') {
          const table = createTable()
          insertBlock(this.content, range, table)
          select(table.rows[0].cells[0], 'start')
        } else {
          const tag = blockTag(key)
          if (tag) toggleBlock(this.content, range, tag)
        }
      })
  }

  /** Insert rendered LaTeX and leave the caret in the document. */
  insertFormula(latex: string, display = false) {
    if (!latex.trim()) return
    this.math?.exit(1)
    this.setMode('write')
    const selection = this.range()
    if (crossesTable(selection) || (display && tableCell(selection.startContainer))) return
    this.edit((range) => {
      const node = formula(latex, display, this.options.inlineFractions)
      if (display) insertBlock(this.content, range, node)
      else insertInline(range, node)
    })
  }

  private openFormula(display: boolean, existing?: HTMLElement) {
    if (this.math?.node === existing && existing) return
    this.math?.exit()
    this.menu.close()
    this.linkPopup.close()
    const range = this.range()
    if (existing) range.selectNode(existing)
    if (crossesTable(range) || (display && tableCell(range.startContainer))) return
    if (this.options.blocks?.length && intersectsBlock(this.content, range)) return
    const commit = this.history.begin(range)
    const start = (node: HTMLElement, at: Range) => {
      let rollback: (() => Range) | undefined
      const inserting = node !== existing
      if (inserting) {
        if (node.tagName === 'SPAN') insertInline(at, node)
        else if (node.dataset.latex) insertBlock(this.content, at, node)
        else rollback = insertDraft(this.content, at, node)
      }
      this.math = new MathSession(
        node,
        {
          change: (value) => {
            if (value === node.dataset.latex) return
            commit()
            node.dataset.latex = value
            this.change()
          },
          exit: (dir) => {
            // Defer an empty insertion until exit so the first $ of $$ is
            // never published as a separate inline formula.
            const remove = dir === 'remove'
            if ((inserting && !remove) || (existing && remove)) commit()
            this.finishMath(dir, rollback)
            if (remove || (inserting && !node.dataset.latex)) this.change()
            else this.update()
          },
          promote: () => {
            if (tableCell(node)) return
            // Reuse the original undo snapshot for the whole shortcut.
            this.finishMath('remove')
            start(formula('', true), this.range())
          },
        },
        this.options.inlineFractions,
      )
      if (inserting && node.dataset.latex) {
        commit()
        this.change()
      }
    }
    start(existing ?? formula(range.toString(), display, this.options.inlineFractions), range)
  }

  private finishMath(direction?: MathExit, rollback?: () => Range) {
    const session = this.math
    if (!session) return
    this.math = undefined
    const { node } = session
    const display = node.matches('div')
    const value = node.dataset.latex!
    const scrollLeft = session.viewport.scrollLeft
    session.destroy()
    const remove = direction === 'remove'
    let caret = document.createRange()
    const left = direction === -1 || direction === 'before'
    if (remove && rollback) {
      caret = rollback()
    } else if (remove) {
      caret.setStartBefore(node)
      node.remove()
      removeEmptyContinuation(caret)
      const parent = caret.startContainer
      if (parent === this.content && !parent.hasChildNodes()) this.content.append(emptyParagraph())
      if (
        parent instanceof HTMLElement &&
        parent.matches('p,li,th,td') &&
        !parent.textContent &&
        !parent.querySelector('br,img,.fo-math')
      )
        parent.append(element('br'))
    } else {
      const replacement = formula(value, display, this.options.inlineFractions)
      node.replaceWith(replacement)
      if (display && scrollLeft) replacement.scrollLeft = scrollLeft
      if (display && typeof direction === 'number') caret = besideBlock(replacement, left)
      else if (left) caret.setStartBefore(replacement)
      else caret.setStartAfter(replacement)
    }
    caret.collapse(true)
    this.saved = caret
    if (direction) {
      this.content.focus({ preventScroll: true })
      setRange(caret)
    }
  }
  private openLink() {
    const r = this.range()
    const link = linkAt(r)
    this.linkPopup.open(
      r,
      link?.textContent ?? r.toString(),
      link ? (link.dataset.url ?? link.getAttribute('href') ?? '') : undefined,
      () => {
        this.content.focus({ preventScroll: true })
        setRange(r)
      },
      (text, url) =>
        this.edit((range) => {
          const a = element('a', '', text)
          a.setAttribute('href', url)
          if (link) {
            const replacement = url ? a : document.createTextNode(text)
            link.replaceWith(replacement)
            after(replacement)
          } else insertInline(range, a)
        }),
    )
  }

  private bind() {
    const { content, source, menu, linkPopup } = this
    const signal = this.events.signal
    document.addEventListener(
      'selectionchange',
      () => {
        if (linkPopup.root.hidden && content.contains(window.getSelection()?.anchorNode ?? null))
          this.update()
      },
      { signal },
    )
    document.addEventListener(
      'pointerdown',
      (e) => {
        if (this.math && !this.math.node.contains(e.target as Node)) this.math?.exit()
        if (!linkPopup.root.hidden && !linkPopup.root.contains(e.target as Node)) linkPopup.close()
        if (!menu.root.contains(e.target as Node) && !this.opener?.contains(e.target as Node))
          menu.close()
        if (content.hidden || e.button !== 0 || e.shiftKey) return
        const edge = blockAtEdge(content, e)
        if (!edge) return
        e.preventDefault()
        if (edge.block === this.math?.node) this.math?.exit(edge.side)
        else {
          content.focus({ preventScroll: true })
          setRange(blockEdge(edge.block, edge.side))
        }
      },
      { signal },
    )
    linkPopup.root.addEventListener(
      'focusout',
      (e) => {
        if (e.relatedTarget && !linkPopup.root.contains(e.relatedTarget as Node)) linkPopup.close()
      },
      { signal },
    )
    window.addEventListener(
      'resize',
      () => {
        menu.position()
        linkPopup.position()
      },
      { signal },
    )
    document.addEventListener(
      'scroll',
      (e) => {
        if (!menu.root.contains(e.target as Node)) menu.close()
        linkPopup.position()
      },
      { capture: true, signal },
    )
    document.addEventListener(
      'keydown',
      (e) => {
        if (menu.root.hidden || !linkPopup.root.hidden || e.isComposing) return
        if (!this.root.contains(e.target as Node)) {
          menu.close()
          return
        }
        menu.handle(e, !this.opener)
      },
      { capture: true, signal },
    )
    source.oninput = () => {
      this.dirtySource = true
      this.change()
    }
    content.onpointerdown = (e) => {
      if (e.defaultPrevented || e.button !== 0 || closest(e.target as Node, '[data-fo-block]'))
        return
      const node = closest(e.target as Node, '.fo-math')
      if (!node || node === this.math?.node) return
      e.preventDefault()
      const scrollLeft = node.scrollLeft
      this.openFormula(node.matches('div'), node)
      this.math?.point(e, scrollLeft)
    }
    content.onclick = (e) => {
      if (closest(e.target as Node, '[data-fo-block]')) return
      if (e.detail && !e.shiftKey && blockAtEdge(content, e)) return
      const math = closest(e.target as Node, '.fo-math')
      if (math) {
        e.preventDefault()
        this.openFormula(math.matches('div'), math)
        return
      }
      const link = closest(e.target as Node, 'a')
      if (link) {
        e.preventDefault()
        select(link)
        this.openLink()
      }
    }
    content.onbeforeinput = (e) => {
      if (this.running || closest(e.target as Node, '[data-fo-block]')) return
      if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') {
        e.preventDefault()
        this.execute(e.inputType === 'historyUndo' ? 'undo' : 'redo')
        return
      }
      if (
        e.cancelable &&
        !e.isComposing &&
        (e.inputType === 'deleteContentBackward' || e.inputType === 'deleteContentForward') &&
        this.clearBlock(e.inputType === 'deleteContentBackward')
      ) {
        e.preventDefault()
        return
      }
      if (this.options.blocks?.length && this.guardBlocks(e.inputType, e.getTargetRanges?.())) {
        e.preventDefault()
        return
      }
      const text =
        e.inputType === 'insertText'
          ? e.data
          : e.inputType === 'deleteContentBackward'
            ? 'Backspace'
            : null
      if (
        e.cancelable &&
        !e.isComposing &&
        text &&
        (menu.filterInput(text) || this.trigger(text))
      ) {
        e.preventDefault()
        return
      }
      const range = this.range()
      this.history.record(range, e.inputType === 'insertText' || e.isComposing)
      if (e.inputType === 'insertText' || e.inputType === 'insertCompositionText')
        prepareInlineInsertion(range)
      else if (
        e.cancelable &&
        (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') &&
        insertBoundaryParagraph(range, e.inputType === 'insertParagraph')
      ) {
        e.preventDefault()
        this.change()
      }
    }
    content.oninput = (e) => {
      if (this.running || closest(e.target as Node, '[data-fo-block]')) return
      // Some browser edits (including IME replacements) have no cancellable
      // beforeinput. Reject a lost boundary before publishing the new value.
      if (this.protectedBlocks.some((block) => block.parentNode !== content)) {
        this.renderDocument()
        select(content.lastChild!, 'start')
        return
      }
      if (
        !content.hasChildNodes() ||
        (content.childNodes.length === 1 && content.firstElementChild?.matches('br'))
      ) {
        content.replaceChildren(emptyParagraph())
        select(content.firstChild!, 'start')
      }
      const input = e as InputEvent
      if (!input.isComposing) {
        if (input.inputType?.startsWith('delete')) {
          const range = this.range()
          if (removeEmptyContinuation(range)) setRange(range)
        }
        if (input.inputType === 'insertText' && !this.completeBlock())
          completeMarkup(
            content,
            this.range(),
            input.data,
            this.history,
            this.options.inlineFractions,
          )
        this.suggest()
      }
      this.change()
    }
    content.onkeydown = (e) => this.key(e)
    // Copy Markdown, not the rendered label or flattened math glyphs.
    const copy = (e: ClipboardEvent) => {
      if (closest(e.target as Node, '[data-fo-block]')) return
      const r = this.range()
      if (r.collapsed || !e.clipboardData) return
      const start = closest(r.startContainer, '[data-fo-block]')
      const end = closest(r.endContainer, '[data-fo-block]')
      if (start) r.setStartBefore(start)
      if (end) r.setEndAfter(end)
      const fragment = r.cloneContents()
      if (!fragment.querySelector('table,pre,.fo-math,[data-fo-block]')) return
      e.preventDefault()
      // A range spanning sibling items clones the li elements without their
      // list. Keep the container so nested blocks retain their indentation.
      const parent = r.commonAncestorContainer
      if (parent instanceof HTMLElement && parent.matches('ul,ol')) {
        const list = parent.cloneNode(false) as HTMLElement
        if (parent.matches('ol')) {
          const index = Array.from(parent.children).findIndex((li) => r.intersectsNode(li))
          list.setAttribute('start', String(Number(parent.getAttribute('start') ?? 1) + index))
        }
        list.append(fragment)
        fragment.append(list)
      }
      e.clipboardData.setData('text/plain', serialize(fragment))
      if (e.type === 'cut')
        this.edit(() => {
          if (selectedBlock(r)) {
            insertBoundaryParagraph(r, false)
            return
          }
          r.deleteContents()
          if (!content.hasChildNodes()) content.append(emptyParagraph())
          setRange(r)
        })
    }
    content.oncopy = copy
    content.oncut = copy
    // Keep pasted markup on the same safe parsing path as loaded documents.
    content.ondrop = (e) => e.preventDefault()
    content.onpaste = (e) => {
      if (closest(e.target as Node, '[data-fo-block]')) return
      e.preventDefault()
      const text = e.clipboardData?.getData('text/plain')
      if (!text) return
      this.edit((range) => {
        if (
          crossesTable(range) &&
          (tableCell(range.startContainer) || tableCell(range.endContainer))
        )
          return
        if (tableCell(range.startContainer) && /[\r\n]/.test(text)) {
          insertInline(range, document.createTextNode(text.replace(/[\r\n]+/g, ' ')))
          return
        }
        if (closest(range.startContainer, 'pre,code')) {
          insertInline(range, document.createTextNode(text))
          return
        }
        const fragment = parse(text, this.options)
        if (
          fragment.childNodes.length === 1 &&
          fragment.firstElementChild?.matches('p:not([data-fo-block])')
        ) {
          const p = fragment.firstElementChild
          const last = p.lastChild
          prepareInlineInsertion(range)
          range.deleteContents()
          const inline = document.createDocumentFragment()
          inline.append(...p.childNodes)
          range.insertNode(inline)
          if (last) after(last)
        } else {
          if (tableCell(range.startContainer)) {
            insertInline(range, document.createTextNode(text))
            return
          }
          const last = fragment.lastElementChild
          // insertBlock already supplies a caret position after the paste.
          if (
            last?.matches('p:has(> br:only-child)') &&
            last.previousElementSibling?.matches('[data-fo-block],hr')
          )
            last.remove()
          // Extension markers are only supported at the document level.
          insertBlock(content, range, fragment, !!fragment.querySelector('[data-fo-block]'))
          if (last?.parentNode && !last.matches('.fo-math,table,hr')) select(last, 'end')
        }
      })
    }
  }

  private completeBlock() {
    const blocks = this.options.blocks
    if (!blocks?.length) return false
    const range = this.range()
    const text = range.startContainer
    const p = text.parentElement
    if (
      !range.collapsed ||
      text.nodeType !== Node.TEXT_NODE ||
      !p?.matches('p,div') ||
      p.parentNode !== this.content ||
      p.childNodes.length !== 1 ||
      range.startOffset !== text.textContent!.length
    )
      return false
    const line = clean(text.textContent!)
    if (!line.trim() || /[\r\n]/.test(line)) return false
    const block = customBlock(line, blocks)
    if (!block) return false
    this.history.record(range)
    const next = emptyParagraph()
    p.replaceWith(block, next)
    select(next, 'start')
    return true
  }

  private clearBlock(backward: boolean) {
    if (this.math) return false
    const range = this.range()
    const boundary = blockBoundary(range)
    const block = selectedBlock(range) ?? (backward ? boundary?.left : boundary?.right)
    if (block) {
      this.edit((r) => {
        r.selectNode(block)
        insertBoundaryParagraph(r, false)
      })
      return true
    }
    // Deleting away from an atom cannot join the two lines. Only an
    // empty neighbor can be removed without changing either block.
    if (boundary) {
      const neighbor = backward ? boundary.right?.previousSibling : boundary.left?.nextSibling
      if (neighbor instanceof HTMLElement && neighbor.hasAttribute('data-fo-block')) return false
      if (neighbor instanceof HTMLElement && neighbor.matches(textBlocks)) {
        if (isEmptyParagraph(neighbor)) this.edit(() => neighbor.remove())
        else setRange(textEdge(neighbor, backward))
      }
      return true
    }
    // Native deletion across the ends of a pre merges code and prose.
    // Preserve the existing empty-code shortcut below.
    const code = closest(range.startContainer, 'pre')
    if (code && hasContent(code) && atTextEdge(range, code, backward)) {
      setRange(blockEdge(code, backward ? 'before' : 'after'))
      return true
    }
    const continuation = paragraphBesideBlock(this.content, range, backward)
    if (continuation) {
      const { block, paragraph, empty } = continuation
      this.edit(() => {
        if (empty) {
          paragraph.remove()
          setRange(blockEdge(block, backward ? 'after' : 'before'))
        } else block.remove()
      })
      return true
    }
    const line = emptyFormattedLine(this.content, range)
    if (!line) return false
    this.menu.close()
    this.edit(() => clearFormattedLine(line))
    return true
  }

  private guardBlocks(inputType: string, targets: StaticRange[] = []) {
    const range = this.range()
    if (intersectsBlock(this.content, range, true)) return true
    // Word deletion, autocorrect and other native edits can extend beyond
    // the visible selection. Check the browser's intended replacement too.
    for (const target of targets) {
      const r = document.createRange()
      r.setStart(target.startContainer, target.startOffset)
      r.setEnd(target.endContainer, target.endOffset)
      if (intersectsBlock(this.content, r, true)) return true
    }
    if (!range.collapsed || !inputType.startsWith('delete')) return false
    if (!/Backward$|Forward$/.test(inputType)) return false
    const block = adjacentBlock(this.content, range, inputType.endsWith('Backward'))
    if (!block) return false
    if (!block.hasAttribute('data-fo-protected')) this.edit(() => block.remove())
    return true
  }

  private moveAcrossBlock(e: KeyboardEvent, range: Range) {
    const left = e.key === 'ArrowLeft' || e.key === 'Home'
    const jump = e.key === 'Home' || e.key === 'End'
    const side = left ? 'before' : 'after'
    const selected = selectedBlock(range)
    if (selected && !e.shiftKey) {
      e.preventDefault()
      setRange(blockEdge(selected, side))
      return
    }
    if (!range.collapsed) return

    const boundary = blockBoundary(range)
    if (boundary) {
      const inward = left ? boundary.left : boundary.right
      if (inward) {
        e.preventDefault()
        if (jump || e.shiftKey) {
          const target = blockEdge(inward, side)
          if (e.shiftKey) window.getSelection()!.extend(target.startContainer, target.startOffset)
          else setRange(target)
        } else if (inward instanceof window.HTMLTableElement) enterTable(inward, left)
        else if (inward.matches('pre')) setRange(textEdge(inward, left))
        else {
          this.openFormula(true, inward)
          if (!left) this.math?.startAtLeft()
        }
      } else if (jump) e.preventDefault()
      else if (!e.shiftKey) {
        const neighbor = left ? boundary.right?.previousSibling : boundary.left?.nextSibling
        if (neighbor instanceof HTMLElement && neighbor.matches(textBlocks)) {
          e.preventDefault()
          setRange(textEdge(neighbor, left))
        } else if (!neighbor && range.startContainer === this.content) e.preventDefault()
      }
      return
    }
    if (jump || e.shiftKey) return
    const code = closest(range.startContainer, 'pre')
    if (code && atTextEdge(range, code, left)) {
      e.preventDefault()
      setRange(blockEdge(code, side))
      return
    }
    const adjacent = arrowTarget(this.content, range, left ? -1 : 1)
    if (!adjacent) return
    e.preventDefault()
    if (adjacent.matches(caretBlocks)) setRange(blockEdge(adjacent, left ? 'after' : 'before'))
    else {
      this.openFormula(false, adjacent)
      if (!left) this.math?.startAtLeft()
    }
  }

  private key(e: KeyboardEvent) {
    if (e.isComposing || e.defaultPrevented) return
    if (closest(e.target as Node, '[data-fo-block]')) return
    if (
      (e.key === 'Backspace' || e.key === 'Delete') &&
      (this.clearBlock(e.key === 'Backspace') ||
        (this.options.blocks?.length &&
          this.guardBlocks(
            e.key === 'Backspace' ? 'deleteContentBackward' : 'deleteContentForward',
          )))
    ) {
      e.preventDefault()
      return
    }
    const atom = closest(e.target as Node, '.fo-math')
    if (atom && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault()
      this.openFormula(atom.matches('div'), atom)
      return
    }
    if (e.metaKey || e.ctrlKey) {
      const name = e.code.startsWith('Digit') ? e.code.slice(5) : e.key.toLowerCase()
      const key = shortcuts[(e.shiftKey ? 'shift+' : '') + name]
      if (key) {
        e.preventDefault()
        this.execute(key)
      }
      return
    }
    if (this.trigger(e.key)) {
      e.preventDefault()
      return
    }
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) this.menu.close()
    const range = this.range()
    const cell = tableCell(range.startContainer)
    if (!this.math && (cell || e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      navigateTable(cell, range, e, (action) => this.edit(action))
      if (e.defaultPrevented) return
    }
    if (e.key === 'Enter' && (blockBoundary(range) || selectedBlock(range))) {
      e.preventDefault()
      this.edit((r) => insertBoundaryParagraph(r, !e.shiftKey))
      return
    }
    if (!e.altKey && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
      this.moveAcrossBlock(e, range)
      return
    }
    if (!range.collapsed) return
    if (cell) return
    const node = range.startContainer
    const block = closest(node, blockSelector)
    if (!block || block === this.content) return
    if (e.key === 'Enter' && !e.shiftKey) {
      if (block.matches('pre') && !e.altKey) {
        e.preventDefault()
        this.edit((r) => insertInline(r, document.createTextNode('\n')))
      } else if (block.matches('pre,h1,h2,h3,h4,h5,h6,blockquote,blockquote > p:last-child')) {
        const container = block.closest('blockquote') ?? block
        const rest = range.cloneRange()
        rest.setEnd(block, block.childNodes.length)
        if (!rest.toString()) {
          e.preventDefault()
          this.edit(() => {
            const p = emptyParagraph()
            container.after(p)
            if (!hasContent(container)) container.remove()
            select(p, 'start')
          })
        }
      }
      return
    }
    if (e.key === ' ' && !closest(node, 'pre,code')) {
      const prefix = range.cloneRange()
      prefix.setStart(block, 0)
      const token = clean(prefix.toString())
      const cmd = triggers[token]
      if (Object.hasOwn(triggers, token)) {
        e.preventDefault()
        this.edit(() => {
          prefix.deleteContents()
          if (!block.textContent) block.replaceChildren(element('br'))
          select(block, 'start')
        })
        this.execute(cmd)
      }
    }
  }
  // Handle both keydown and beforeinput before the browser changes the selection.
  private trigger(text: string) {
    if (this.math || (text !== '\\' && text !== '$')) return false
    const range = this.range()
    const start = range.startContainer
    if (
      closest(start, '.fo-math') ||
      (closest(start, 'code,pre') && (range.collapsed || text === '$'))
    )
      return false
    if (text === '\\') {
      if (range.collapsed) return false
      this.opener = undefined
      this.menu.forSelection(
        range,
        (key) => {
          setRange(range)
          this.execute(key)
        },
        tableCell(start),
      )
      return true
    }
    this.menu.close()
    if (
      range.collapsed &&
      start.nodeType === Node.TEXT_NODE &&
      start.textContent![range.startOffset - 1] === '\\'
    ) {
      this.edit((r) => {
        r.setStart(start, range.startOffset - 1)
        insertInline(r, document.createTextNode('$'))
      })
    } else this.openFormula(false)
    return true
  }
  private suggest() {
    this.menu.close()
    this.opener = undefined
    const r = this.range()
    const node = r.startContainer
    if (!r.collapsed || node.nodeType !== Node.TEXT_NODE || closest(node, 'code')) return
    const before = node.textContent!.slice(0, r.startOffset)
    const match = before.match(/(?<!\\)\\([\w-]*)$/)
    if (!match) return
    const query = match[1]
    if (closest(node, 'pre') && query.toLowerCase() !== 'codeblock') return
    r.setStart(node, r.startOffset - query.length - 1)
    this.menu.open(suggestions(query, tableCell(node)), r, (key) => {
      this.edit(() => {
        r.deleteContents()
        // Without a placeholder Chrome can move native formatting to the previous line.
        const block = closest(node, blockSelector)
        if (
          block &&
          block !== this.content &&
          !block.textContent &&
          !block.querySelector('br,img,.fo-math,hr')
        ) {
          block.replaceChildren(element('br'))
          select(block, 'start')
        } else setRange(r)
      })
      this.execute(key)
    })
  }
}
