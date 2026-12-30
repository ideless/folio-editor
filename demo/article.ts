import type { MarkdownEditor } from '../src/index.js'
import { fromMarkdown } from 'mdast-util-from-markdown'
import { math } from 'micromark-extension-math'
import { mathFromMarkdown } from 'mdast-util-math'

const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!

function panel(id: string, trigger: string, breakpoint: number) {
  const container = $('#' + id)
  const button = $(trigger)
  const compact = matchMedia(`(max-width: ${breakpoint}px)`)
  function show(open: boolean) {
    container.hidden = !open
    button.setAttribute('aria-expanded', String(open))
  }
  function dismiss() {
    if (compact.matches) show(false)
  }
  compact.onchange = () => show(!compact.matches)
  show(!compact.matches)
  button.onclick = () => show(!!container.hidden)
  $('#hide-' + id).onclick = () => show(false)
  document.addEventListener('click', (e) => {
    if (!container.contains(e.target as Node) && !button.contains(e.target as Node)) dismiss()
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') dismiss()
  })
  return dismiss
}

function appearance() {
  for (const radio of document.querySelectorAll<HTMLInputElement>('#appearance input')) {
    const key = 'folio.' + radio.name
    try {
      if (localStorage.getItem(key) === radio.value) radio.checked = true
    } catch {}
    if (radio.checked) document.documentElement.dataset[radio.name] = radio.value
    radio.onchange = () => {
      document.documentElement.dataset[radio.name] = radio.value
      try {
        localStorage.setItem(key, radio.value)
      } catch {}
    }
  }
}

function outline(editor: MarkdownEditor, dismiss: () => void) {
  const list = $('#sections')
  const source = $<HTMLTextAreaElement>('.fo-source')
  const top = document.createElement('button')
  top.textContent = '(Top)'
  function mark(item: Element) {
    if (item.hasAttribute('aria-current')) return
    list.querySelector('[aria-current]')?.removeAttribute('aria-current')
    item.setAttribute('aria-current', 'location')
  }
  top.onclick = () => {
    target = undefined
    mark(top)
    dismiss()
    source.scrollTop = 0
    window.scrollTo(0, 0)
  }
  let headings: HTMLElement[] = []
  let target: HTMLElement | undefined
  function highlight() {
    // Near the end of the document a selected heading may not reach the top.
    if (
      target &&
      target.getBoundingClientRect().top < innerHeight &&
      window.scrollY + innerHeight >= document.documentElement.scrollHeight - 1
    )
      return
    target = undefined
    let current = 0
    headings.forEach((heading, i) => {
      if (heading.getBoundingClientRect().top <= 110) current = i + 1
    })
    mark(list.children[current])
  }
  window.addEventListener(
    'scroll',
    () => {
      if (editor.mode === 'write') highlight()
    },
    { passive: true },
  )

  function refresh() {
    target = undefined
    list.replaceChildren(top)
    headings = []
    function add(label: string, depth: number, jump: () => void) {
      const item = document.createElement('button')
      item.textContent = label.trim() || 'Untitled section'
      if (depth > 2) item.className = 'subsection'
      item.onclick = () => {
        dismiss()
        jump()
        mark(item)
      }
      list.append(item)
    }
    if (editor.mode === 'write') {
      headings = Array.from(editor.content.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6'))
      if (headings[0]?.matches('h1:first-child')) headings.shift()
      for (const heading of headings) {
        add(heading.textContent, Number(heading.tagName[1]), () => {
          target = heading
          heading.scrollIntoView()
        })
      }
    } else {
      // Use Markdown offsets so heading-like lines in code and equations are skipped.
      const tree = fromMarkdown(source.value, {
        extensions: [math()],
        mdastExtensions: [mathFromMarkdown()],
      })
      tree.children.forEach((node, i) => {
        if (node.type !== 'heading' || !node.position || (!i && node.depth === 1)) return
        const { start, end } = node.position
        const label = source.value
          .slice(start.offset, end.offset)
          .split('\n')[0]
          .replace(/^ *#+ +/, '')
        add(label, node.depth, () => {
          source.focus()
          source.setSelectionRange(start.offset!, end.offset!)
        })
      })
    }
    highlight()
  }
  new MutationObserver(refresh).observe(source, { attributes: true, attributeFilter: ['hidden'] })
  return refresh
}

function search(editor: MarkdownEditor, notice: (message: string) => void) {
  const input = $<HTMLInputElement>('#query')
  const source = $<HTMLTextAreaElement>('.fo-source')
  let next = 0
  input.oninput = () => {
    next = 0
  }
  $('#search').onsubmit = (event) => {
    event.preventDefault()
    const term = input.value.trim()
    if (!term) return
    const pattern = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
    const matches: (() => void)[] = []
    if (editor.mode === 'markdown') {
      for (const { index } of source.value.matchAll(pattern)) {
        matches.push(() => {
          source.focus()
          source.setSelectionRange(index, index + term.length)
        })
      }
    } else {
      // Keep phrases searchable across inline formatting without changing the editable DOM.
      const blocks = 'p,h1,h2,h3,h4,h5,h6,li,pre,td,th'
      for (const block of editor.content.querySelectorAll(blocks)) {
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
        const runs: { node: Node; offset: number }[] = []
        let text = ''
        while (walker.nextNode()) {
          const node = walker.currentNode
          if (
            node.parentElement?.closest(blocks) !== block ||
            node.parentElement.closest('[contenteditable=false]')
          ) {
            text += '\n'
          } else {
            runs.push({ node, offset: text.length })
            text += node.textContent
          }
        }
        for (const { index } of text.matchAll(pattern)) {
          matches.push(() => {
            const end = index + term.length
            const startRun = runs.filter((run) => run.offset <= index).pop()!
            const endRun = runs.filter((run) => run.offset < end).pop()!
            editor.content.focus({ preventScroll: true })
            const selection = window.getSelection()!
            selection.setBaseAndExtent(
              startRun.node,
              index - startRun.offset,
              endRun.node,
              end - endRun.offset,
            )
            const rect = selection.getRangeAt(0).getBoundingClientRect()
            if (rect.top < 100 || rect.bottom > innerHeight)
              window.scrollBy(0, rect.top - innerHeight / 2)
          })
        }
      }
    }
    if (!matches.length) return notice('No matches found')
    next %= matches.length
    matches[next++]()
    notice(`${next} of ${matches.length} ${matches.length === 1 ? 'match' : 'matches'}`)
  }
}

export function setupArticle(editor: MarkdownEditor, notice: (message: string) => void) {
  $('.document-bar').append($('.fo-switch'))
  const dismiss = panel('contents', '#menu', 920)
  panel('appearance', '#show-appearance', 1119)
  appearance()
  search(editor, notice)
  return outline(editor, dismiss)
}
