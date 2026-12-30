import { FormulaInput } from 'forma-input'
import type { MarkdownOptions } from './markdown.js'
import { element, positionCommandMenu } from './ui.js'

export type MathExit = -1 | 1 | 'before' | 'after' | 'remove'
interface Callbacks {
  change: (value: string) => void
  exit: (direction?: MathExit) => void
  promote: () => void
}

/** One live Forma instance, owned by a non-editable atom in the document. */
export class MathSession {
  readonly field: FormulaInput
  readonly viewport: HTMLElement
  private keyboard: HTMLTextAreaElement
  private events = new AbortController()
  private error = element('span', 'fo-math-error')
  private syncing = false

  constructor(
    readonly node: HTMLElement,
    private callbacks: Callbacks,
    inlineFractions?: MarkdownOptions['inlineFractions'],
  ) {
    const display = node.matches('div')
    const value = node.dataset.latex ?? ''
    const invalid = node.classList.contains('fo-invalid')
    node.className = 'fo-math fo-live'
    node.removeAttribute('title')
    node.removeAttribute('tabindex')
    node.role = 'group'
    node.setAttribute('aria-label', display ? 'Block formula' : 'Inline formula')
    node.replaceChildren()
    this.field = new FormulaInput(node, {
      display,
      inlineFractions,
      value: invalid ? '' : value,
      toolbar: false,
      onChange: (latex) => {
        this.error.hidden = true
        if (!this.syncing) callbacks.change(latex)
      },
      // Arrow exits stop at the outside edge. Submit and Tab can continue into prose.
      onExit: (direction) =>
        this.deferExit(display ? (direction === 1 ? 'after' : 'before') : direction),
      onError: (e) => this.warn(e.message),
    })
    const { signal } = this.events
    const input = node.querySelector<HTMLElement>('.fm-input')!
    this.keyboard = input.querySelector('textarea')!
    // Forma rebuilds its symbol menu on each query and positions it relative
    // to the formula. Use the same editor bounds as document commands.
    const menu = input.querySelector<HTMLElement>('.fm-menu')!
    const positionMenu = () => {
      if (!menu.hidden) positionCommandMenu(menu, this.keyboard, 110)
    }
    const changes = new window.MutationObserver(positionMenu)
    changes.observe(menu, { childList: true })
    window.addEventListener('resize', positionMenu, { signal })
    window.addEventListener('scroll', positionMenu, { capture: true, signal })
    // Keep long equations scrollable without clipping the caret or menus in
    // ordinary inline expressions.
    const viewport = input.querySelector<HTMLElement>('.fm-viewport')!
    this.viewport = viewport
    const row = input.querySelector<HTMLElement>('.fm-field')!
    const size = new ResizeObserver(() => {
      viewport.classList.toggle('fo-wide', row.offsetWidth > viewport.clientWidth)
      positionMenu()
    })
    size.observe(node.closest('.fo-editor')!)
    size.observe(row)
    size.observe(viewport)
    signal.addEventListener('abort', () => {
      size.disconnect()
      changes.disconnect()
    })
    this.error.role = 'alert'
    this.error.hidden = true
    node.append(this.error)

    // A second dollar promotes an empty inline field to display math, or
    // closes a filled inline field so typing can continue in the paragraph.
    const dollar = (e: KeyboardEvent | InputEvent) => {
      if (display || e.isComposing || !e.cancelable || input.classList.contains('fm-searching'))
        return
      if (
        'key' in e
          ? e.key !== '$' || e.metaKey || e.ctrlKey
          : e.inputType !== 'insertText' || e.data !== '$'
      )
        return
      e.preventDefault()
      e.stopImmediatePropagation()
      if (this.field.value) callbacks.exit(1)
      else callbacks.promote()
    }
    this.keyboard.addEventListener('keydown', dollar, { capture: true, signal })
    this.keyboard.addEventListener('beforeinput', dollar, { capture: true, signal })

    let empty = false
    this.keyboard.addEventListener(
      'keydown',
      (e) => {
        // Forma blurs on Escape. Chrome can run the focusout microtask
        // before keydown bubbles back to the formula.
        if (e.key === 'Escape' && !e.isComposing) this.leaving = 1
        empty = !this.field.value && !input.classList.contains('fm-searching')
      },
      { capture: true, signal },
    )
    node.addEventListener('formula-submit', () => this.deferExit(1), { signal })
    node.addEventListener(
      'keydown',
      (e) => {
        if (e.target !== this.keyboard || e.isComposing) return
        // Forma handles nested slots, menus and matrix cells first.
        if (e.key === 'Tab' && !e.defaultPrevented) {
          e.preventDefault()
          this.deferExit(e.shiftKey ? -1 : 1)
        } else if (e.key === 'Escape' && document.activeElement === this.keyboard) {
          this.leaving = undefined
        } else if ((e.key === 'Backspace' || e.key === 'Delete') && empty && !node.dataset.latex) {
          this.deferExit('remove')
        }
      },
      { signal },
    )
    // A textarea nested in a contenteditable still bubbles its input and
    // clipboard events. Only Forma should interpret those while it has focus.
    for (const name of ['input', 'beforeinput', 'copy', 'cut', 'paste', 'click']) {
      node.addEventListener(
        name,
        (e) => {
          e.stopPropagation()
        },
        { signal },
      )
    }
    node.addEventListener('keydown', (e) => e.stopPropagation(), { signal })
    const blur = () =>
      queueMicrotask(() => {
        if (!signal.aborted && !node.contains(document.activeElement)) callbacks.exit(this.leaving)
      })
    node.addEventListener('focusout', blur, { signal })
    if (invalid) this.repairSource(value)
    else this.field.focus()
  }

  private warn(message: string) {
    this.error.textContent = message
    this.error.hidden = false
  }
  private repairSource(value: string) {
    const source = element('input', 'fo-latex')
    source.value = value
    source.setAttribute('aria-label', 'LaTeX')
    source.spellcheck = false
    source.placeholder = 'Enter LaTeX'
    source.oninput = () => {
      this.syncing = true
      try {
        this.field.value = source.value
        this.error.hidden = true
        this.callbacks.change(source.value)
      } catch (e) {
        this.warn((e as Error).message)
      } finally {
        this.syncing = false
      }
    }
    source.onkeydown = (e) => {
      if (e.key === 'Escape' || e.key === 'Enter') {
        e.preventDefault()
        if (!this.error.hidden && e.key === 'Enter') return
        this.error.hidden = true
        this.field.focus()
      }
    }
    this.node.append(source)
    this.keyboard.addEventListener('focus', () => source.remove(), {
      signal: this.events.signal,
    })
    source.focus()
    source.select()
    this.warn('Edit the LaTeX to repair this formula.')
  }
  exit(direction?: MathExit) {
    this.callbacks.exit(direction)
  }
  private leaving?: MathExit
  private deferExit(direction: MathExit) {
    this.leaving = direction
    queueMicrotask(() => {
      if (!this.events.signal.aborted) this.callbacks.exit(direction)
    })
  }
  startAtLeft() {
    this.keyboard.dispatchEvent(
      new window.KeyboardEvent('keydown', { key: 'Home', cancelable: true }),
    )
  }
  point(event: PointerEvent, scrollLeft: number) {
    // The first pointerdown landed on static MathML. Replay it against the
    // mounted field so Forma maps that same point into its nested row tree.
    if (this.node.querySelector('.fo-latex')) return
    const { viewport } = this
    // Restore the reading position before hit testing, ahead of ResizeObserver.
    if (scrollLeft) {
      viewport.classList.add('fo-wide')
      viewport.scrollLeft = scrollLeft
    }
    const init = {
      clientX: event.clientX,
      clientY: event.clientY,
      pointerId: event.pointerId,
      shiftKey: event.shiftKey,
      button: 0,
      cancelable: true,
    }
    const target = document.elementFromPoint(event.clientX, event.clientY)
    const hit = target && viewport.contains(target) ? target : viewport
    hit.dispatchEvent(new PointerEvent('pointerdown', { ...init, bubbles: true }))
    // Focusing an operator can briefly scroll to the old caret at the end.
    viewport.scrollLeft = scrollLeft
    if (event.isTrusted) viewport.setPointerCapture(event.pointerId)
  }
  destroy() {
    this.events.abort()
    this.field.destroy()
  }
}
