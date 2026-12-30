import { MarkdownEditor } from '../dist/index.js'
import '../src/style.css'

const stage = document.querySelector('#stage')
const editor = new MarkdownEditor(stage)
const $ = (s) => stage.querySelector(s)
let failures = 0,
  passed = 0
function check(label, run) {
  const row = document.createElement('p')
  try {
    run()
    row.textContent = 'Pass — ' + label
    passed++
  } catch (e) {
    row.textContent = 'Fail — ' + label + ' — ' + e.message
    row.className = 'fail'
    failures++
  }
  document.querySelector('#report').append(row)
}
function expect(value) {
  if (editor.value !== value)
    throw Error('expected ' + JSON.stringify(value) + ' got ' + JSON.stringify(editor.value))
}
function start(value = '') {
  editor.value = value
  editor.content.focus()
  const r = document.createRange()
  r.selectNodeContents(editor.content.firstChild)
  const s = window.getSelection()
  s.removeAllRanges()
  s.addRange(r)
}
function type(value) {
  for (const c of value) document.execCommand('insertText', false, c)
}
for (const [command, expected] of [
  ['bold', '**test**'],
  ['italic', '*test*'],
  ['strike', '~~test~~'],
  ['code', '`test`'],
  ['quote', '> test'],
  ['bulletList', '- test'],
  ['orderedList', '1. test'],
  ['codeBlock', '```\ntest\n```'],
]) {
  check(command + ' button and undo', () => {
    start('test')
    $('[data-command="' + command + '"]').click()
    expect(expected)
    editor.execute('undo')
    expect('test')
  })
}
check('heading menu', () => {
  start('test')
  $('[aria-label="Text style"]').click()
  $('[aria-label="Heading 2"]').click()
  expect('## test')
})
check('keyboard shortcut at empty caret', () => {
  start()
  editor.content.dispatchEvent(
    new KeyboardEvent('keydown', { ctrlKey: true, key: 'b', bubbles: true }),
  )
  type('test')
  expect('**test**')
})
check('backslash command and typing in new heading', () => {
  start()
  type('\\h2')
  editor.content.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
  )
  type('Heading')
  expect('## Heading')
})
for (const [command, expected] of [
  ['paragraph', 'next'],
  ['h2', '## next'],
  ['quote', '> next'],
  ['codeBlock', '```\nnext\n```'],
  ['bulletList', '- next'],
  ['orderedList', '1. next'],
]) {
  check('typed ' + command + ' formats the current heading in place', () => {
    start('# Before\n\nAfter')
    getSelection().collapseToEnd()
    type('\\' + command)
    key('Enter')
    editor.execute('undo')
    expect('# Before\n\nAfter')
    editor.execute('redo')
    type('next')
    expect(expected.replace('next', 'Beforenext') + '\n\nAfter')
  })
}
check('a backslash heading command on selected words formats their paragraph', () => {
  start('one two three\n\nAfter')
  const t = $('p').firstChild
  getSelection().setBaseAndExtent(t, 4, t, 7)
  for (const k of '\\h2') key(k)
  key('Enter')
  expect('## one two three\n\nAfter')
})
check('a typed inline command styles only subsequent typing', () => {
  start('one three')
  getSelection().collapse($('p').firstChild, 4)
  type('\\bold')
  key('Enter')
  type('two')
  expect('one **two**three')
})
for (const [command, selector, expected] of [
  ['quote', 'blockquote', '> next'],
  ['h2', 'h2', '## next'],
  ['codeBlock', 'pre', '```\nnext\n```'],
  ['bulletList', 'li', '- next'],
]) {
  check(command + ' on a new line keeps the previous paragraph intact', () => {
    start('Before')
    getSelection().collapseToEnd()
    document.execCommand('insertParagraph')
    type('\\' + command)
    key('Enter')
    const block = editor.content.querySelector(selector)
    if (!block || block.textContent || !block.contains(getSelection().anchorNode))
      throw Error(editor.content.innerHTML)
    type('next')
    expect('Before\n\n' + expected)
  })
}
for (const [command, selector] of [
  ['bulletList', 'li'],
  ['orderedList', 'li'],
  ['quote', 'blockquote'],
  ['h2', 'h2'],
  ['codeBlock', 'pre'],
]) {
  for (const deletion of ['Backspace', 'Delete']) {
    check(deletion + ' turns an empty ' + command + ' into a paragraph in place', () => {
      start('Before')
      getSelection().collapseToEnd()
      document.execCommand('insertParagraph')
      type('\\' + command)
      key('Enter')
      key(deletion)
      const p = editor.content.lastElementChild
      if (!p.matches('p') || p.textContent || !p.contains(getSelection().anchorNode))
        throw Error(editor.content.innerHTML)
      editor.execute('undo')
      if (!$(selector)?.contains(getSelection().anchorNode)) throw Error('block not restored')
      editor.execute('redo')
      type('next')
      expect('Before\n\nnext')
    })
  }
}
check('inline math typing and Forma structural editing', () => {
  start()
  type('See $x$')
  $('.fo-math').click()
  if ($('.fo-math-tools, .fm-bar') || $('.fo-tools').hidden) throw Error('toolbar changed')
  type('\\frac')
  key('Enter')
  if (!$('.fo-content .fm-field') || $('dialog[open]')) throw Error('not in place')
  $('p').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
  if (!$('.fo-content mfrac') || !editor.value.includes('\\frac')) throw Error(editor.value)
  editor.execute('undo')
  expect('See $x$')
})
check('block formula inserted between text runs', () => {
  start('ab')
  getSelection().collapse($('p').firstChild, 1)
  editor.insertFormula('x+y', true)
  expect('a\n\n$$\nx+y\n$$\n\nb')
})
check('toolbar fits phone, tablet, and desktop widths', () => {
  for (const size of [320, 390, 768, 928, 971, 1001, 1024, 1061, 1090]) {
    stage.style.width = size + 'px'
    const tools = $('.fo-tools')
    if (tools.scrollWidth > tools.clientWidth + 1) throw Error('clipped at ' + size + 'px')
  }
})

function key(key) {
  document.activeElement.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
  )
}
async function mathChecks() {
  stage.style.width = '1090px'
  check('inline and block math keep the same font size while editing', () => {
    start('See $x$\n\n$$\nx\n$$')
    const size = getComputedStyle($('span.fo-math > math')).fontSize
    if (getComputedStyle($('div.fo-math > math')).fontSize !== size) throw Error('block size')
    for (const tag of ['span', 'div']) {
      $(tag + '.fo-math').click()
      if (getComputedStyle($(tag + '.fo-live .fm-field > math')).fontSize !== size)
        throw Error('editing size changed for ' + tag)
    }
  })
  check('radicals keep their spacing when a formula becomes editable', () => {
    const latex = 'a+\\frac{1}{\\sigma\\sqrt{2\\pi}}+\\sqrt[3]{x}+b'
    start('See $' + latex + '$\n\n$$\n' + latex + '\n$$')
    for (const tag of ['span', 'div']) {
      const node = $(tag + '.fo-math')
      const bounds = () => node.querySelector('math > mrow').getBoundingClientRect()
      const before = bounds()
      node.click()
      const after = bounds()
      if (Math.abs(before.left - after.left) > 0.1 || Math.abs(before.width - after.width) > 0.1)
        throw Error('radical spacing changed for ' + tag)
    }
  })
  check('full inline fractions match display fraction sizes while reading and editing', () => {
    const full = new MarkdownEditor(stage, {
      value: 'See $\\frac{1}{2}$\n\n$$\n\\frac{1}{2}\n$$',
      inlineFractions: 'full',
      toolbar: false,
    })
    try {
      const size = (tag) =>
        getComputedStyle(full.content.querySelector(tag + '.fo-math mfrac mn')).fontSize
      const display = size('div')
      if (size('span') !== display) throw Error('inline numerator size')
      full.content.querySelector('span.fo-math').click()
      if (size('span') !== display) throw Error('editing changed numerator size')
    } finally {
      full.destroy()
    }
  })
  check('Forma algebra dialog updates inline math and preserves document undo', () => {
    start('See $x+x$')
    $('.fo-math').click()
    type('\\cas-dialog')
    key('Enter')
    const dialog = $('.fm-dialog[open]')
    if (!dialog?.contains(document.activeElement)) throw Error('missing dialog focus')
    dialog.style.width = '300px'
    if (dialog.scrollWidth > dialog.clientWidth) throw Error('dialog content clipped')
    dialog.querySelector('[aria-label="Run"]').click()
    expect('See $2x$')
    editor.execute('undo')
    expect('See $x+x$')
  })
  check('dollar then backslash fraction with nested slot navigation', () => {
    start()
    type('See ')
    key('$')
    if (!$('span.fo-live') || document.activeElement !== $('.fm-keyboard'))
      throw Error('no inline field')
    type('\\frac')
    key('Enter')
    if (!$('.fo-live mfrac') || document.activeElement !== $('.fm-keyboard'))
      throw Error('no math caret')
    type('a')
    key('Tab')
    type('b')
    expect('See $\\frac{a}{b}$')
    key('ArrowRight')
    key('ArrowRight')
  })
  await Promise.resolve()
  check('continue typing after leaving a fraction', () => {
    if ($('.fo-live') || document.activeElement !== editor.content) throw Error('still editing')
    type('!')
    expect('See $\\frac{a}{b}$!')
  })
  check('single click targets the numerator without moving the equation', () => {
    start('Example\n\n$$\\frac{12}{34}$$')
    const node = $('.fo-math')
    node.scrollIntoView({ block: 'center' })
    const rect = $('mfrac mn').getBoundingClientRect()
    node.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        clientX: rect.left + 1,
        clientY: rect.top + rect.height / 2,
      }),
    )
    const live = $('.fm-field mfrac mn').getBoundingClientRect()
    type('7')
    expect('Example\n\n$$\n\\frac{712}{34}\n$$')
    if (Math.abs(live.top - rect.top) > 3 || Math.abs(live.left - rect.left) > 3)
      throw Error('shift ' + (live.left - rect.left) + ',' + (live.top - rect.top))
  })
  check('clicking prose releases the field', () => {
    $('p').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))
    if ($('.fo-live') || $('.fo-tools').hidden) throw Error('still active')
  })
  check('inline symbol menu works without a document command', () => {
    start('abc')
    getSelection().collapse($('p').firstChild, 3)
    editor.execute('formula')
    type('\\sqrt')
    if (!$('.fm-searching') || !$('.fo-popover').hidden) throw Error('wrong menu')
    key('Enter')
    type('x')
    expect('abc$\\sqrt{x}$')
  })
  check('escape leaves the root formula', () => {
    key('Escape')
    key('Escape')
  })
  await Promise.resolve()
  check('focus returns to document', () => {
    if (document.activeElement !== editor.content || $('.fo-live')) throw Error('caret lost')
  })
  check('inline caret stays on the text baseline', () => {
    start('Here $x$ now')
    const rect = $('.fo-math mi').getBoundingClientRect()
    $('.fo-math').click()
    const live = $('.fm-field mi').getBoundingClientRect()
    if (Math.abs(live.top - rect.top) > 3 || Math.abs(live.left - rect.left) > 3)
      throw Error('shift ' + (live.left - rect.left) + ',' + (live.top - rect.top))
    key('ArrowRight')
  })
  await Promise.resolve()
  check('no LaTeX commands appear in prose', () => {
    start()
    type('\\')
    const labels = [...$('.fo-popover').querySelectorAll('button')].map((b) => b.textContent)
    if (labels[0] !== 'Inline math' || labels[1] !== 'Math container')
      throw Error('expected plain math labels')
    type('sqrt')
    if (!$('.fo-popover').hidden || $('.fm-input')) throw Error('LaTeX suggested outside formula')
  })
  check('inline-math command enters Forma, closing dollar continues text', () => {
    start()
    type('Try \\inline-math')
    key(' ')
    if (!$('span.fo-live')) throw Error('missing inline formula')
    type('z')
    key('$')
    type('!')
    expect('Try $z$!')
  })
  check('math-container command inserts a block', () => {
    start()
    type('\\math-container')
    key('Enter')
    if (!$('div.fo-live')) throw Error('missing display field')
    type('x')
    expect('$$\nx\n$$')
  })
  check('selected text survives menu filtering and Escape', () => {
    start('keep')
    for (const k of '\\frac') key(k)
    if (!$('.fo-no-match') || getSelection().toString() !== 'keep') throw Error('selection lost')
    key('Escape')
    if (!$('.fo-popover').hidden || getSelection().toString() !== 'keep')
      throw Error('escape lost selection')
    expect('keep')
  })
  check('keyboard command styles exactly the selection', () => {
    start('one two three')
    const t = $('p').firstChild
    getSelection().setBaseAndExtent(t, 4, t, 7)
    for (const k of '\\bold') key(k)
    expect('one two three')
    key('Enter')
    expect('one **two** three')
  })
  check('pointer command converts selected text into math', () => {
    start('x+y')
    key('\\')
    $('.fo-popover [aria-label="Inline math"]').click()
    expect('$x+y$')
  })
  check('Escape keeps an empty display formula', () => {
    start('ab')
    getSelection().collapse($('p').firstChild, 1)
    editor.execute('displayFormula')
    key('Escape')
  })
  await Promise.resolve()
  check('continued typing after an empty display formula', () => {
    type('z')
    expect('a\n\n$$\n$$\n\nzb')
  })
  stage.style.width = '390px'
  editor.value = '# Example\n\nA note with $x^2$ and **bold** text.'
  document.querySelector('#summary').textContent = passed + ' passed, ' + failures + ' failed'
}
mathChecks()

const fields = document.createElement('div')
fields.id = 'fields'
document.body.append(fields)
new MarkdownEditor(fields, {
  value: 'Before\n<!-- idea -->\n<!-- proof -->',
  blocks: [
    {
      match: /^<!-- (\w+) -->$/,
      render(match) {
        const label = document.createElement('div')
        label.className = 'field-label'
        label.textContent = match[1]
        return label
      },
      deletable: false,
    },
  ],
})
