import { test, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { MarkdownEditor } from '../dist/index.js'
import { parse, serialize } from '../dist/markdown.js'
import { select } from '../dist/editing.js'

const { window } = new JSDOM('<!doctype html><body></body>', { pretendToBeVisual: true })
for (const k of [
  'window',
  'document',
  'Node',
  'Element',
  'HTMLElement',
  'HTMLButtonElement',
  'DocumentFragment',
  'DOMRect',
  'AbortController',
  'CustomEvent',
  'getComputedStyle',
  'innerHeight',
  'innerWidth',
])
  globalThis[k] = window[k]
// jsdom does not provide MathMLElement.dataset, geometry or Forma's modal dialog behavior.
Object.defineProperty(window.Element.prototype, 'dataset', {
  get() {
    return (this._attrs ??= {})
  },
})
Object.defineProperty(window.Element.prototype, 'style', {
  get() {
    return (this._style ??= document.createElement('span').style)
  },
})
document.fonts = new window.EventTarget()
globalThis.getComputedStyle = () => ({ fontSize: '32px' })
globalThis.ResizeObserver = class {
  observe() {}
  disconnect() {}
}
window.HTMLDialogElement.prototype.close = function () {
  this.open = false
}
window.HTMLDialogElement.prototype.showModal = function () {
  this.open = true
}
window.HTMLElement.prototype.getAnimations = () => []
window.Range.prototype.getBoundingClientRect = () => new window.DOMRect()
document.queryCommandState = () => false

let editor
function mount(value, opts = {}) {
  editor = new MarkdownEditor(document.body, { value, ...opts })
  return editor.content
}
const $ = (s) => document.querySelector(s)
afterEach(() => {
  editor?.destroy()
  editor = undefined
  window.getSelection().removeAllRanges()
})

test('round trips formatted text, lists, code, links, images, quotes, and both forms of math', () => {
  const value = [
    '# Sample',
    'A *line* of **text** with ~~strike~~ and `code`.',
    '- aa\n- bb',
    '3. one\n4. two',
    '> Alpha $x^2$',
    '$$\n\\frac{1}{2}\n$$',
    '[example](https://example.com)\n![picture](x.jpg)',
    '```js\nx < 10\n```',
    '---',
  ].join('\n\n')
  const dom = parse(value)
  assert.equal(dom.querySelectorAll('math').length, 2)
  assert.equal(serialize(dom), value)
  assert.equal(serialize(parse('$$a+b$$')), '$$\na+b\n$$')
})
test('literal HTML stays inert', () => {
  const dom = parse('<script>bad()</script>')
  assert.equal(dom.querySelector('script'), null)
  assert.match(dom.textContent, /script/)
})

test('links and images preserve arbitrary URL schemes', () => {
  const source = '[Note](notes://open/42) ![Photo](file:///tmp/photo.jpg)'
  const dom = parse(source)
  assert.equal(dom.querySelector('a').getAttribute('href'), 'notes://open/42')
  assert.equal(dom.querySelector('img').getAttribute('src'), 'file:///tmp/photo.jpg')
  assert.equal(serialize(dom), source)
})

test('resolved image URLs only affect display', () => {
  const dom = parse('![Photo][id]\n\n[id]: asset:42', { resolveImage: (url) => 'blob:' + url })
  assert.equal(dom.querySelector('img').getAttribute('src'), 'blob:asset:42')
  assert.equal(serialize(dom), '![Photo](asset:42)')
})

test('list continuation lines render display math between paragraphs and nested blocks', () => {
  const source = [
    '9. **Given** $x$',
    '   $$x+1$$',
    '   then *solve*',
    '   - $$',
    '     y',
    '     $$',
    '10. Keep $$z$$ inline',
  ].join('\n')
  const dom = parse(source)
  const item = dom.querySelector('li')
  assert.deepEqual(
    Array.from(item.children, (el) => el.tagName),
    ['P', 'DIV', 'P', 'UL'],
  )
  assert.equal(item.querySelector('strong').textContent, 'Given')
  assert.equal(item.querySelector('em').textContent, 'solve')
  assert.deepEqual(
    Array.from(dom.querySelectorAll('div.fo-math'), (el) => el.dataset.latex),
    ['x+1', 'y'],
  )
  assert.deepEqual(
    Array.from(dom.querySelectorAll('span.fo-math'), (el) => el.dataset.latex),
    ['x', 'z'],
  )
  const normalized = source.replace('$$x+1$$', () => '$$\n   x+1\n   $$').replace('$$z$$', '$z$')
  assert.equal(serialize(dom), normalized)
  assert.equal(serialize(parse(normalized)), normalized)
})

test('inserting display math splits only the selected text in the innermost item', () => {
  const source = '3. outer\n   - **abcd** tail\n   - next\n4. last'
  const root = mount(source)
  const text = $('strong').firstChild
  window.getSelection().setBaseAndExtent(text, 1, text, 3)
  editor.insertFormula('x', true)
  const result =
    '3. outer\n   - **a**\n     $$\n     x\n     $$\n     **d** tail\n   - next\n4. last'
  assert.equal(editor.value, result)
  assert.equal(window.getSelection().anchorNode, $('ul li > div.fo-math + p'))
  assert.equal(root.querySelectorAll('li').length, 4)
  editor.execute('undo')
  assert.equal(editor.value, source)
  assert.equal(window.getSelection().toString(), 'bc')
  editor.execute('redo')
  assert.equal(editor.value, result)
})

test('beforeinput handles a paragraph after display math within the same list item', () => {
  const root = mount('- Intro\n  $$x$$\n  **After**\n- Next')
  const backspace = () =>
    root.dispatchEvent(
      new window.InputEvent('beforeinput', {
        inputType: 'deleteContentBackward',
        cancelable: true,
      }),
    )
  const paragraph = $('div.fo-math + p')
  const blank = document.createElement('p')
  blank.append(document.createElement('br'))
  paragraph.before(blank)
  select(blank, 'start')
  assert.equal(backspace(), false)
  assert.equal(paragraph.previousSibling, $('div.fo-math'))
  assert.equal(window.getSelection().anchorNode, $('li'))
  assert.equal(window.getSelection().anchorOffset, 2)

  const text = $('strong').firstChild
  select(text, 'end')
  assert.equal(backspace(), true)
  select(text)
  assert.equal(backspace(), true)
  select(text, 'start')
  assert.equal(backspace(), false)
  assert.equal($('div.fo-math'), null)
  assert.equal(window.getSelection().anchorNode, text)
  assert.equal(window.getSelection().anchorOffset, 0)
  assert.equal($('li:last-child').textContent, 'Next')
  editor.execute('undo')
  assert.ok($('li > div.fo-math + p > strong'))
})

test('beforeinput inserts a paragraph between adjacent blocks and undo restores the boundary', () => {
  const root = mount('$$x$$\n\n```js\ncode\n```')
  window.getSelection().collapse(root, 1)
  const enter = new window.InputEvent('beforeinput', {
    inputType: 'insertParagraph',
    cancelable: true,
  })
  root.dispatchEvent(enter)
  assert.ok(enter.defaultPrevented)
  assert.equal($('div.fo-math + p').outerHTML, '<p><br></p>')
  assert.equal(window.getSelection().anchorNode, $('div.fo-math + p'))
  assert.equal($('pre').textContent, 'code')
  editor.execute('undo')
  assert.ok($('div.fo-math + pre'))
  assert.equal(window.getSelection().anchorNode, root)
  assert.equal(window.getSelection().anchorOffset, 1)
  press(root, 'Delete')
  assert.ok($('div.fo-math + p'))
  assert.equal($('pre'), null)
})

test('backward deletion at a display boundary replaces it with an editable paragraph', async () => {
  const root = mount('Before\n\n$$x$$')
  $('div.fo-math').click()
  press($('.fm-keyboard'), 'ArrowRight')
  await Promise.resolve()
  assert.equal(window.getSelection().anchorNode, root)
  assert.equal(window.getSelection().anchorOffset, 2)
  const deletion = new window.InputEvent('beforeinput', {
    inputType: 'deleteContentBackward',
    cancelable: true,
  })
  root.dispatchEvent(deletion)
  assert.ok(deletion.defaultPrevented)
  assert.equal(root.innerHTML, '<p>Before</p><p><br></p>')
  assert.equal(window.getSelection().anchorNode, root.lastChild)
  assert.equal(window.getSelection().anchorOffset, 0)
  assert.equal(editor.value, 'Before')
  editor.execute('undo')
  assert.equal(root.lastChild.dataset.latex, 'x')
  assert.equal(window.getSelection().anchorNode, root)
})

test('document-ending math needs no placeholder on load, insert or paste', () => {
  const root = mount('$$x$$')
  editor.focus()
  assert.equal(root.childNodes.length, 1)
  assert.equal(window.getSelection().anchorNode, root)
  editor.insertFormula('y', true)
  const paste = new window.Event('paste', { cancelable: true })
  paste.clipboardData = { getData: () => '$$z$$' }
  root.dispatchEvent(paste)
  assert.deepEqual(
    Array.from(root.children, (el) => el.dataset.latex),
    ['x', 'y', 'z'],
  )
  assert.equal(window.getSelection().anchorNode, root)
  assert.equal(window.getSelection().anchorOffset, 3)
  editor.insertFormula('a')
  assert.equal(root.querySelector('div.fo-math + p > span.fo-math').dataset.latex, 'a')
})

test('a final display in a list needs no placeholder after insertion, paste or editing', async () => {
  const root = mount('- outer\n  - inner\n- next')
  const item = $('li li')
  select(item, 'end')
  editor.insertFormula('x', true)
  assert.equal(item.lastChild, $('li li > div.fo-math'))
  assert.equal(window.getSelection().anchorNode, item)
  const paste = new window.Event('paste', { cancelable: true })
  paste.clipboardData = { getData: () => '$$y$$' }
  root.dispatchEvent(paste)
  assert.equal(item.lastChild.dataset.latex, 'y')
  item.lastChild.click()
  press($('.fm-keyboard'), 'Enter')
  await Promise.resolve()
  assert.equal(item.lastChild.dataset.latex, 'y')
  assert.equal(item.querySelectorAll('p').length, 1)
  assert.equal(
    editor.value,
    '- outer\n  - inner\n    $$\n    x\n    $$\n    $$\n    y\n    $$\n- next',
  )
})

test('pasting a display into an existing multi-block item keeps its other blocks', () => {
  const root = mount('- first\n\n  second\n  - child\n- next')
  select($('li > p').firstChild, 'end')
  const paste = new window.Event('paste', { cancelable: true })
  paste.clipboardData = { getData: () => '$$x$$' }
  root.dispatchEvent(paste)
  assert.equal(editor.value, '- first\n  $$\n  x\n  $$\n  second\n  - child\n- next')
  assert.equal(window.getSelection().anchorNode, $('li > div.fo-math + p'))
  assert.equal($('li > div.fo-math + p').textContent, 'second')
})

test('block commands and tables stay in the item when Markdown is reloaded', () => {
  mount('- example\n- next')
  select($('li').firstChild, 'end')
  editor.execute('codeBlock')
  assert.equal($('li > pre').textContent, 'example')
  press(editor.content, 'Enter')
  assert.equal($('li > pre').textContent, 'example\n')
  editor.value = '- beforeafter\n- next'
  window.getSelection().collapse($('li').firstChild, 6)
  editor.execute('table')
  assert.equal($('li > table').rows.length, 3)
  const dom = parse(editor.value)
  assert.equal(dom.querySelector('li > table').rows.length, 3)
  assert.equal(dom.querySelector('li > table + p').textContent, 'after')
  assert.equal(dom.querySelector('li:last-child').textContent, 'next')
})

test('explicitly deleting a new empty display restores its list item and caret', async () => {
  const source = '1. first\n2. middle\n3. last'
  mount(source)
  const first = $('li')
  const last = $('li:last-child')
  window.getSelection().collapse($('li:nth-child(2)').firstChild, 3)
  editor.execute('math-container')
  assert.ok($('li:nth-child(2) > div.fo-live'))
  press($('.fm-keyboard'), 'Delete')
  await Promise.resolve()
  assert.equal(editor.value, source)
  assert.equal($('li'), first)
  assert.equal($('li:last-child'), last)
  assert.equal(window.getSelection().anchorNode, $('li:nth-child(2)').firstChild)
  assert.equal(window.getSelection().anchorOffset, 3)
})

test('changing and removing list markers keeps an item’s blocks together', () => {
  mount('3. first\n4. before\n   $$\n   x\n   $$\n   after\n5. last')
  select($('li > p:last-child').firstChild, 'end')
  editor.execute('bulletList')
  assert.equal(editor.value, '3. first\n\n- before\n  $$\n  x\n  $$\n  after\n\n5. last')
  assert.equal($('ul').children.length, 1)
  editor.execute('bulletList')
  assert.equal(editor.value, '3. first\n\nbefore\n\n$$\nx\n$$\n\nafter\n\n5. last')
  assert.equal(window.getSelection().anchorNode.textContent, 'after')
})

const fields = {
  match: /^ *<!-- (\w+) --> *$/g,
  render(match) {
    const el = document.createElement('section')
    el.className = 'field-label'
    el.textContent = match[1].toUpperCase()
    el.onclick = () => el.classList.add('clicked')
    return el
  },
  editable: false,
  deletable: false,
}

test('custom blocks preserve source, empty sections and references across prose edits', () => {
  const content = mount('[a][id]\r\n<!-- first -->\r\n  <!-- second -->  \r\n[id]: /ref', {
    blocks: [fields],
  })
  assert.equal($('a').getAttribute('href'), '/ref')
  const labels = content.querySelectorAll('.field-label')
  assert.deepEqual(
    Array.from(labels, (el) => el.textContent),
    ['FIRST', 'SECOND'],
  )
  for (const label of labels) {
    assert.equal(label.getAttribute('contenteditable'), 'false')
    assert.equal(label.nextSibling.outerHTML, '<p><br></p>')
  }
  labels[0].nextSibling.textContent = 'body'
  content.dispatchEvent(new window.Event('input'))
  assert.equal(editor.value, '[a](/ref)\n\n<!-- first -->\n\nbody\n\n  <!-- second -->  ')
  editor.setMode('markdown')
  assert.equal($('textarea').value, editor.value)
  $('textarea').value = '<!-- changed -->\n\nnew'
  $('textarea').dispatchEvent(new window.Event('input'))
  editor.setMode('write')
  assert.equal($('.field-label').textContent, 'CHANGED')
  assert.equal($('p').textContent, 'new')
})

test('only standalone extension lines outside code and math become blocks', () => {
  const value = [
    'inline <!-- prose --> and `<!-- literal -->`',
    '~~~html\n<!-- code -->\n~~~',
    '    <!-- indented -->',
    '$$\n<!-- math -->\n$$',
    '$a\n:::inside\nb$',
    '$x\n<!-- inline -->\ny$',
    'text\n:::outside\nend',
    '<!-- yes -->',
  ].join('\n\n')
  const content = mount(value, { blocks: [fields, { ...fields, match: /:::(\w+)/ }] })
  assert.deepEqual(
    Array.from(content.querySelectorAll('section'), (el) => el.textContent),
    ['OUTSIDE', 'YES'],
  )
  assert.equal($('code').textContent, '<!-- literal -->')
  assert.equal($('pre').textContent, '<!-- code -->')
  assert.equal($('div.fo-math').dataset.latex, '<!-- math -->')
  assert.equal($('span.fo-math').dataset.latex, 'a\n:::inside\nb')
  assert.equal(content.querySelectorAll('span.fo-math')[1].dataset.latex, 'x\n<!-- inline -->\ny')
  assert.equal(serialize(parse('<!-- yes -->')), '\\<!-- yes -->')
})

test('protected blocks guard selections, commands, native replacement ranges and cut', () => {
  const value = 'one\n\n<!-- field -->\n\ntwo'
  const content = mount(value, { blocks: [fields] })
  select(content)
  const before = (inputType, targets) => {
    const e = new window.InputEvent('beforeinput', { inputType, cancelable: true })
    if (targets) e.getTargetRanges = () => targets
    assert.equal(content.dispatchEvent(e), false)
  }
  before('insertText')
  before('deleteContentBackward')
  before('deleteByCut')
  editor.execute('code')
  editor.execute('inline-math')
  editor.insertFormula('x')
  let copied
  for (const name of ['paste', 'copy', 'cut']) {
    const event = new window.Event(name, { cancelable: true })
    event.clipboardData = { getData: () => 'replace', setData: (_, value) => (copied = value) }
    assert.equal(content.dispatchEvent(event), false)
    assert.equal(editor.value, value)
    if (name !== 'paste') assert.equal(copied, value)
  }
  const target = window.getSelection().getRangeAt(0).cloneRange()
  select(content.firstChild, 'start')
  before('insertReplacementText', [target])
  select(content.firstChild, 'end')
  before('deleteContentForward')
  select(content.lastChild, 'start')
  before('deleteContentBackward')
  // Simulate a browser edit delivered without a cancellable beforeinput.
  content.replaceChildren('replacement')
  content.dispatchEvent(new window.InputEvent('input', { inputType: 'insertCompositionText' }))
  assert.equal(editor.value, value)
  assert.equal(serialize(content), value)
  assert.equal($('.field-label').textContent, 'FIELD')
})

test('pasted deletable blocks support atomic deletion, history and live renderers', () => {
  const content = mount('', { blocks: [{ ...fields, deletable: true }] })
  select($('p'), 'start')
  const paste = new window.Event('paste', { cancelable: true })
  paste.clipboardData = { getData: () => '<!-- one -->\n<!-- two -->' }
  content.dispatchEvent(paste)
  assert.equal(editor.value, '<!-- one -->\n\n<!-- two -->')
  assert.equal(content.children.length, 4)
  select(content.lastChild, 'start')
  press(content, 'Backspace')
  assert.equal(editor.value, '<!-- one -->')
  editor.execute('undo')
  assert.equal(editor.value, '<!-- one -->\n\n<!-- two -->')
  $('.field-label').click()
  assert.ok($('.field-label').classList.contains('clicked'))
  editor.execute('redo')
  assert.equal(editor.value, '<!-- one -->')
  select($('.field-label'))
  const cut = new window.Event('cut', { cancelable: true })
  let clipboard
  cut.clipboardData = { setData: (_, text) => (clipboard = text) }
  content.dispatchEvent(cut)
  assert.equal(clipboard, '<!-- one -->')
  assert.equal(editor.value, '')
  editor.execute('undo')
  assert.equal(editor.value, '<!-- one -->')
})
test('source changes, silent external setter and lifecycle', () => {
  const changes = []
  mount('Start', { onChange: (md) => changes.push(md) })
  editor.value = 'New'
  editor.setMode('markdown')
  const el = $('textarea')
  assert.equal(el.value, 'New')
  el.value = '# Heading\n\n$y$'
  el.dispatchEvent(new window.Event('input'))
  editor.setMode('write')
  assert.equal($('h1').textContent, 'Heading')
  assert.equal($('span.fo-math').dataset.latex, 'y')
  assert.deepEqual(changes, [el.value])
  editor.destroy()
  assert.equal($('.fo-editor'), null)
})
test('inline command, selection, undo, and redo', () => {
  mount('abc')
  select($('p'))
  editor.execute('code')
  assert.equal(editor.value, '`abc`')
  editor.execute('undo')
  assert.equal(editor.value, 'abc')
  assert.equal(window.getSelection().toString(), 'abc')
  editor.execute('redo')
  assert.equal(editor.value, '`abc`')
})
test('direct inline and display insertion at a caret and full document undo', () => {
  mount('left right')
  window.getSelection().collapse($('p').firstChild, 4)
  editor.insertFormula('x')
  assert.equal(editor.value, 'left$x$ right')
  editor.insertFormula('a+b', true)
  assert.match(editor.value, /^left\$x\$\n\n\$\$\na\+b\n\$\$\n\n/)
  assert.equal($('p:last-child').textContent, ' right')
  editor.execute('undo')
  editor.execute('undo')
  assert.equal(editor.value, 'left right')
})
function typeMath(text) {
  const input = $('.fm-keyboard')
  input.value = text
  input.dispatchEvent(
    new window.InputEvent('input', { data: text, inputType: 'insertText', bubbles: true }),
  )
}
function press(target, key) {
  target.dispatchEvent(
    new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
  )
}
test('Forma lives inside the formula and updates Markdown without an apply step', () => {
  const changes = []
  mount('Before $x$ after', { onChange: (md) => changes.push(md) })
  $('span.fo-math').click()
  assert.ok($('.fo-content span.fo-math .fm-field'))
  assert.equal(document.activeElement, $('.fm-keyboard'))
  assert.ok($('.fo-link-popup').hidden)
  assert.equal($('.fo-math-tools, .fm-bar, .fo-latex'), null)
  assert.equal($('.fo-tools').hidden, false)
  typeMath('y')
  assert.equal(editor.value, 'Before $xy$ after')
  assert.equal(changes.at(-1), editor.value)
  editor.setMode('markdown')
  assert.equal($('.fo-source').value, editor.value)
  assert.ok(!$('.fm-input'))
  editor.setMode('write')
  editor.execute('undo')
  assert.equal(editor.value, 'Before $x$ after')
  editor.execute('redo')
  assert.ok(!$('.fm-input'))
  assert.equal(editor.value, 'Before $xy$ after')
})
test('inline fraction sizing stays consistent during editing and leaves Markdown intact', async () => {
  const source = 'A $\\frac{1}{2}$ and $\\tfrac{3}{4}$\n\n$$\n\\frac{5}{6}\n$$'
  const styles = () =>
    Array.from(document.querySelectorAll('mfrac > mrow:first-child'), (row) =>
      row.getAttribute('data-math-style'),
    )
  mount(source)
  assert.deepEqual(styles(), ['script', 'script', 'text'])
  editor.destroy()
  mount(source, { inlineFractions: 'full' })
  const expected = ['text', 'script', 'text']
  assert.deepEqual(styles(), expected)
  $('span.fo-math').click()
  assert.deepEqual(styles(), expected)
  press($('.fm-keyboard'), 'Enter')
  await Promise.resolve()
  assert.ok(!$('.fo-live'))
  assert.deepEqual(styles(), expected)
  assert.equal(editor.value, source)
})
test('invalid formulas still offer inline LaTeX repair', () => {
  mount('Before $x}$ after')
  $('.fo-invalid').click()
  const source = $('.fo-live .fo-latex')
  assert.equal(document.activeElement, source)
  source.value = '\\frac{a}{b}'
  source.dispatchEvent(new window.Event('input'))
  assert.ok($('.fm-field mfrac'))
  assert.equal(editor.value, 'Before $\\frac{a}{b}$ after')
  press(source, 'Enter')
  assert.equal(document.activeElement, $('.fm-keyboard'))
  assert.equal($('.fo-latex'), null)
})
function command(text) {
  const content = mount('')
  const p = $('p')
  p.textContent = text
  select(p.firstChild, 'end')
  content.dispatchEvent(new window.Event('input'))
  return content
}
test('backward deletion exits only an empty quote, including without keydown', () => {
  const content = mount('Before\n\n>\n\nAfter')
  function backspace() {
    return content.dispatchEvent(
      new window.InputEvent('beforeinput', {
        inputType: 'deleteContentBackward',
        cancelable: true,
        bubbles: true,
      }),
    )
  }
  select($('blockquote'), 'start')
  assert.equal(backspace(), false)
  assert.equal(content.innerHTML, '<p>Before</p><p><br></p><p>After</p>')
  assert.equal(window.getSelection().anchorNode, content.children[1])
  for (const value of ['> text', '> ![image](x.png)', '> $x$']) {
    editor.value = value
    select($('blockquote p'), 'start')
    assert.equal(backspace(), true)
    assert.equal(editor.value, value)
  }
})
test('backslash opens commands in prose, slash remains literal', async () => {
  command('Try /math')
  assert.ok($('.fo-popover').hidden)
  editor.destroy()
  const content = command('Try \\inline-math')
  assert.ok(!$('.fo-popover').hidden)
  press(content, 'Enter')
  assert.ok($('.fo-live'))
  typeMath('x')
  assert.equal(editor.value, 'Try $x$')
  press($('.fm-keyboard'), 'Enter')
  await Promise.resolve()
  assert.ok(!$('.fo-live'))
  assert.equal(editor.value, 'Try $x$')
})
test('a typed block command preserves inline formatting and the caret in the same line', () => {
  const value = 'A **word** here\n\nAfter'
  const content = mount(value)
  const text = $('strong').firstChild
  text.insertData(2, '\\h2')
  window.getSelection().collapse(text, 5)
  content.dispatchEvent(new window.Event('input'))
  $('.fo-popover [aria-label="Heading 2"]').click()
  assert.equal(content.firstChild.outerHTML, '<h2>A <strong>word</strong> here</h2>')
  assert.equal(content.children.length, 2)
  assert.equal(window.getSelection().anchorNode, $('strong').firstChild)
  assert.equal(window.getSelection().anchorOffset, 2)
  assert.equal(content.lastChild.textContent, 'After')
  editor.execute('undo')
  assert.equal(editor.value, value)
  assert.equal(window.getSelection().anchorNode, $('strong').firstChild)
  assert.equal(window.getSelection().anchorOffset, 2)
})
test('LaTeX suggestions appear only in Forma', () => {
  const content = command('Try \\frac')
  assert.ok($('.fo-popover').hidden)
  assert.equal($('.fo-popover button'), null)
  assert.equal($('.fm-input'), null)
  editor.value = 'Try'
  $('p').firstChild.appendData(' ')
  select($('p').lastChild, 'end')
  press(content, '$')
  typeMath('\\frac')
  assert.ok($('.fm-searching'))
  press($('.fm-keyboard'), 'Enter')
  assert.ok($('.fo-live mfrac'))
  typeMath('a')
  press($('.fm-keyboard'), 'Tab')
  typeMath('b')
  assert.equal(editor.value, 'Try $\\frac{a}{b}$')
  typeMath('\\sqrt')
  assert.ok($('.fm-searching'))
  assert.ok($('.fo-popover').hidden)
  press($('.fm-keyboard'), 'Enter')
  typeMath('y')
  assert.equal(editor.value, 'Try $\\frac{a}{b\\sqrt{y}}$')
})
test('arrows cross formula boundaries and leave document undo untouched on a visit', async () => {
  const content = mount('a$x$b')
  window.getSelection().collapse($('p').firstChild, 1)
  press(content, 'ArrowRight')
  assert.ok($('.fo-live'))
  press($('.fm-keyboard'), 'ArrowLeft')
  await Promise.resolve()
  assert.equal($('.fo-live'), null)
  assert.equal(window.getSelection().anchorNode, $('p'))
  assert.equal(window.getSelection().anchorOffset, 1)
  assert.ok($('.fo-tools [data-command=undo]').disabled)
  window.getSelection().collapse($('p').lastChild, 0)
  press(content, 'ArrowLeft')
  typeMath('y')
  assert.equal(editor.value, 'a$xy$b')
  press($('.fm-keyboard'), 'ArrowRight')
  await Promise.resolve()
  assert.equal(window.getSelection().anchorOffset, 2)
})
test('live formulas ignore outer paste logic and dispose on value replacement', () => {
  mount('$$x$$')
  $('.fo-math').click()
  const paste = new window.Event('paste', { cancelable: true, bubbles: true })
  paste.clipboardData = { getData: () => '\\sqrt{a}' }
  $('.fm-keyboard').dispatchEvent(paste)
  assert.equal(editor.value, '$$\nx\\sqrt{a}\n$$')
  editor.value = 'done'
  assert.equal($('.fm-input'), null)
  assert.equal($('.fo-math-tools'), null)
  assert.equal($('.fo-tools').hidden, false)
  assert.equal(editor.content.textContent, 'done')
})
test('relative links and undo', () => {
  mount('Read more')
  select($('p'))
  editor.execute('link')
  $('.fo-link-popup [aria-label=URL]').value = '/details'
  $('[aria-label=Apply]').click()
  assert.equal(editor.value, '[Read more](/details)')
  editor.execute('undo')
  assert.equal(editor.value, 'Read more')
})
test('closing Markdown markers converts only the last run, with undo', () => {
  for (const [value, selector] of [
    ['Hi **there**', 'strong'],
    ['Try *em*', 'em'],
    ['Hi ~~you~~', 's'],
    ['Use `x`', 'code'],
    ['So $a^2$', 'span.fo-math msup'],
    ['$$y$$', 'div.fo-math'],
  ]) {
    const content = mount('')
    const p = $('p')
    p.textContent = value
    select(p.firstChild, 'end')
    content.dispatchEvent(
      new window.InputEvent('input', { inputType: 'insertText', data: value.at(-1) }),
    )
    assert.ok($(selector), value)
    editor.execute('undo')
    assert.equal(content.textContent, value)
    editor.destroy()
  }
})
test('pasting Markdown keeps styles without accepting HTML', () => {
  const content = mount('left right')
  window.getSelection().collapse($('p').firstChild, 4)
  const paste = new window.Event('paste', { cancelable: true })
  paste.clipboardData = { getData: () => '**bold** $y$' }
  content.dispatchEvent(paste)
  assert.ok(paste.defaultPrevented)
  assert.equal($('strong').textContent, 'bold')
  assert.equal($('.fo-math').dataset.latex, 'y')
  assert.equal($('p').textContent, 'leftbold y right')
})
test('insert into an unfocused empty editor without a leading hard break', () => {
  mount('')
  editor.insertFormula('a')
  assert.equal(editor.value, '$a$')
})
test('a second dollar opens display math without showing math controls', () => {
  const content = mount('')
  press(content, '$')
  press($('.fm-keyboard'), '$')
  assert.ok($('div.fo-live'))
  assert.equal($('.fo-math-tools, .fm-bar, .fo-latex'), null)
  assert.equal($('.fo-tools').hidden, false)
  typeMath('x')
  assert.equal(editor.value, '$$\nx\n$$')
})
test('empty inline math survives blur, reload and reopening', async () => {
  const changes = []
  const content = mount('ab', { onChange: (value) => changes.push(value) })
  window.getSelection().collapse($('p').firstChild, 1)
  press(content, '$')
  $('.fm-keyboard').blur()
  await Promise.resolve()
  assert.deepEqual(changes, ['a$ $b'])
  assert.ok($('span.fo-math .fm-empty'))
  editor.value = editor.value
  assert.equal($('span.fo-math').dataset.latex, '')
  $('span.fo-math').click()
  typeMath('x')
  assert.equal(editor.value, 'a$x$b')
})

test('clearing a formula keeps it until explicitly removed', async () => {
  mount('a$x$b')
  $('.fo-math').click()
  press($('.fm-keyboard'), 'Backspace')
  press($('.fm-keyboard'), 'Tab')
  await Promise.resolve()
  assert.equal(editor.value, 'a$ $b')
  $('.fo-math').click()
  press($('.fm-keyboard'), 'Backspace')
  await Promise.resolve()
  assert.equal(editor.value, 'ab')
  editor.execute('undo')
  assert.equal(editor.value, 'a$ $b')
  editor.execute('undo')
  assert.equal(editor.value, 'a$x$b')
})
test('remove formula and undo', async () => {
  mount('a$x$b')
  $('.fo-math').click()
  press($('.fm-keyboard'), 'Backspace')
  press($('.fm-keyboard'), 'Backspace')
  await Promise.resolve()
  assert.equal(editor.value, 'ab')
  editor.execute('undo')
  assert.equal(editor.value, 'a$x$b')
})
function clipboard(type, text) {
  const event = new window.Event(type, { cancelable: true })
  event.clipboardData = {
    setData(format, data) {
      if (format === 'text/plain') text = data
    },
    getData: (format) => (format === 'text/plain' ? text : ''),
  }
  editor.content.dispatchEvent(event)
  assert.ok(event.defaultPrevented, type)
  return text
}
test('copy and paste preserve mixed inline styles without a formula in the selection', () => {
  const source = '**bold** *italic* ~~gone~~ `x` [here](/a)'
  const content = mount(source + '\n\nTarget')
  select(content.firstChild)
  const text = clipboard('copy')
  assert.equal(text, source)
  select(content.lastChild)
  clipboard('paste', text)
  assert.equal(editor.value, source + '\n\n' + source)
  editor.execute('undo')
  assert.equal(editor.value, source + '\n\nTarget')
})
test('copying part of a word keeps every enclosing inline style and the link', () => {
  const content = mount('See [**_partial_**](/abc) here.\n\nTarget')
  const word = $('em').firstChild
  window.getSelection().setBaseAndExtent(word, 1, word, 4)
  const text = clipboard('copy')
  assert.equal(text, '[**_art_**](/abc)')
  select(content.lastChild)
  clipboard('paste', text)
  assert.equal(content.lastChild.querySelector('a[href="/abc"] strong em').textContent, 'art')
})
test('cutting through formatted text leaves no empty link or code markers and supports undo', () => {
  const source = 'Before [link](/url) and `code` after'
  mount(source)
  window.getSelection().setBaseAndExtent($('a').firstChild, 0, $('code').firstChild, 4)
  assert.equal(clipboard('cut'), '[link](/url) and `code`')
  assert.equal(editor.value, 'Before  after')
  editor.execute('undo')
  assert.equal(editor.value, source)
})
test('whole text blocks keep their heading, quote or list marker', () => {
  mount('## Heading\n\n> Quote\n\n3. first\n4. second\n5. third')
  for (const [selector, expected] of [
    ['h2', '## Heading'],
    ['blockquote p', '> Quote'],
    ['li:nth-child(2)', '4. second'],
  ]) {
    select($(selector).firstChild)
    assert.equal(clipboard('copy'), expected)
  }
  window.getSelection().setBaseAndExtent($('ol'), 1, $('ol'), 3)
  assert.equal(clipboard('copy'), '4. second\n5. third')
})
test('copy preserves styles in a cell and keeps cells separate across a row', () => {
  const source = '| A | B |\n| - | - |\n| **one** | *two* |'
  mount(source)
  select($('td'))
  assert.equal(clipboard('copy'), '**one**')
  window.getSelection().setBaseAndExtent($('strong').firstChild, 0, $('em').firstChild, 3)
  const row = parse(clipboard('cut'))
  assert.equal(row.querySelector('th strong').textContent, 'one')
  assert.equal(row.querySelector('th + th em').textContent, 'two')
  assert.equal(editor.value, source)
})
test('clipboard carries LaTeX instead of flattened math glyphs', () => {
  mount('Example $a^2$')
  select($('p'))
  assert.equal(clipboard('copy'), 'Example $a^2$')
})
test('copying numbered items retains the display math and its indentation', () => {
  const source = '9. second\n   $$\n   x\n   $$\n   after\n10. last'
  mount('8. first\n' + source)
  window.getSelection().setBaseAndExtent($('ol'), 1, $('ol'), 3)
  assert.equal(clipboard('copy'), source)
})
test('leaving an empty display keeps the block and moves to the following paragraph', async () => {
  const content = mount('ab')
  window.getSelection().collapse($('p').firstChild, 1)
  editor.execute('displayFormula')
  assert.ok($('div.fo-live'))
  press($('.fm-keyboard'), 'Escape')
  await Promise.resolve()
  assert.equal(editor.value, 'a\n\n$$\n$$\n\nb')
  assert.equal($('div.fo-math').dataset.latex, '')
  assert.equal(window.getSelection().anchorNode, $('div.fo-math + p'))
  assert.equal(window.getSelection().anchorOffset, 0)
  editor.execute('undo')
  assert.equal(editor.value, 'ab')
  editor.execute('redo')
  assert.equal(content.querySelector('div.fo-math').dataset.latex, '')
  editor.value = editor.value
  assert.ok($('div.fo-math .fm-empty'))
})
test('math-container inserts a block and the command list has no LaTeX symbols', () => {
  const content = command('\\')
  const menu = $('.fo-popover')
  assert.deepEqual(
    [...menu.querySelectorAll('button')].slice(0, 2).map((b) => b.textContent),
    ['Inline math', 'Math container'],
  )
  assert.doesNotMatch(menu.textContent, /\\inline-math|\\math-container/)
  assert.doesNotMatch(menu.textContent, /\\frac|\\sqrt|\\sum|\\alpha|LaTeX/)
  $('p').textContent = '\\math-container'
  select($('p').firstChild, 'end')
  content.dispatchEvent(new window.Event('input'))
  assert.equal(menu.querySelectorAll('button').length, 1)
  press(content, ' ')
  assert.ok($('div.fo-live'))
  typeMath('a')
  assert.equal(editor.value, '$$\na\n$$')
})
test('backslash preserves the selected text through filtering, no matches, and escape', () => {
  const changes = []
  const content = mount('Keep this', { onChange: (value) => changes.push(value) })
  select($('p'))
  for (const k of '\\frac') press(content, k)
  assert.ok(!$('.fo-popover').hidden)
  assert.ok($('.fo-no-match'))
  assert.equal(window.getSelection().toString(), 'Keep this')
  press(content, 'Escape')
  assert.ok($('.fo-popover').hidden)
  assert.equal(window.getSelection().toString(), 'Keep this')
  assert.deepEqual(changes, [])
  assert.equal(editor.value, 'Keep this')
})
test('selected text becomes the argument of a command, undo restores its selection', () => {
  const content = mount('a test here')
  window.getSelection().setBaseAndExtent($('p').firstChild, 2, $('p').firstChild, 6)
  for (const k of '\\code') press(content, k)
  assert.equal($('.fo-query').textContent, '\\code')
  assert.equal(editor.value, 'a test here')
  press(content, 'Enter')
  assert.equal(editor.value, 'a `test` here')
  editor.execute('undo')
  assert.equal(window.getSelection().toString(), 'test')
})
test('clicking inline-math uses the preserved selection', () => {
  const content = mount('x+y')
  select($('p'))
  press(content, '\\')
  $('.fo-popover [aria-label="Inline math"]').click()
  assert.equal(editor.value, '$x+y$')
  assert.ok($('.fo-live'))
})
test('a dollar immediately starts math, another returns to prose, and double dollar creates a block', () => {
  const content = mount('ab')
  window.getSelection().collapse($('p').firstChild, 1)
  press(content, '$')
  assert.equal(document.activeElement, $('.fm-keyboard'))
  assert.ok($('span.fo-live'))
  assert.equal(editor.value, 'ab')
  typeMath('x')
  assert.equal(editor.value, 'a$x$b')
  press($('.fm-keyboard'), '$')
  assert.equal($('.fo-live'), null)
  assert.equal(window.getSelection().anchorOffset, 2)
  press(content, '$')
  press($('.fm-keyboard'), '$')
  assert.ok($('div.fo-live'))
})
test('beforeinput supports dollar and selected backslash without keydown, leaving code alone', () => {
  const content = mount('x')
  select($('p'))
  function input(data) {
    return content.dispatchEvent(
      new window.InputEvent('beforeinput', {
        inputType: 'insertText',
        data,
        cancelable: true,
        bubbles: true,
      }),
    )
  }
  assert.equal(input('\\'), false)
  assert.ok($('.fo-query'))
  press(content, 'Escape')
  assert.equal(input('$'), false)
  assert.equal(editor.value, '$x$')
  editor.value = '`a`'
  select($('code').firstChild, 'end')
  assert.equal(input('$'), true)
  assert.ok(!$('.fo-live'))
})

test('block buttons and commands toggle the same caret line or selected lines', () => {
  const root = mount('one\ntwo\nthree')
  window.getSelection().collapse($('p').firstChild, 5)
  $('[data-command=bulletList]').click()
  assert.equal(editor.value, 'one\n\n- two\n\nthree')
  editor.execute('bulletList')
  assert.equal(editor.value, 'one\n\ntwo\n\nthree')
  const [a, b] = root.children
  window.getSelection().setBaseAndExtent(a.firstChild, 1, b.firstChild, 2)
  for (const key of '\\orderedList') press(root, key)
  press(root, 'Enter')
  assert.equal(editor.value, '1. one\n2. two\n\nthree')
  assert.equal(window.getSelection().toString(), 'netw')
  $('[data-command=orderedList]').click()
  assert.equal(editor.value, 'one\n\ntwo\n\nthree')
  editor.execute('quote')
  assert.equal(editor.value, '> one\n>\n> two\n\nthree')
  editor.execute('quote')
  assert.equal(editor.value, 'one\n\ntwo\n\nthree')
})

test('toggling a middle item preserves the surrounding numbered lists', () => {
  mount('3. first\n4. middle\n5. last')
  select($('li:nth-child(2)').firstChild, 'end')
  editor.execute('orderedList')
  assert.equal(editor.value, '3. first\n\nmiddle\n\n5. last')
  editor.execute('orderedList')
  assert.equal(editor.value, '3. first\n4. middle\n5. last')
  editor.execute('undo')
  assert.equal(editor.value, '3. first\n\nmiddle\n\n5. last')
})

test('link popup accepts arbitrary URL schemes', () => {
  mount('[Call](tel:123)')
  assert.equal($('a').getAttribute('href'), 'tel:123')
  $('a').click()
  const url = $('[aria-label=URL]')
  assert.equal(url.value, 'tel:123')
  url.value = 'sms:456'
  press(url, 'Enter')
  assert.equal($('a').getAttribute('href'), 'sms:456')
  assert.equal(editor.value, '[Call](sms:456)')
})

test('link popup validates, cancels, edits and removes links', () => {
  mount('[Read](/more)')
  $('a').click()
  const url = $('[aria-label=URL]')
  assert.equal(document.activeElement, url)
  url.value = '   '
  press(url, 'Enter')
  assert.ok($('.fo-error').textContent)
  press(url, 'Escape')
  assert.equal(editor.value, '[Read](/more)')
  assert.equal(window.getSelection().toString(), 'Read')
  $('a').click()
  $('[aria-label=URL]').value = '/elsewhere'
  press($('[aria-label=URL]'), 'Enter')
  assert.equal(editor.value, '[Read](/elsewhere)')
  $('a').click()
  $('[aria-label="Remove link"]').click()
  assert.equal(editor.value, 'Read')
})

test('GFM tables preserve alignment, escaped pipes, formatting and inline math', () => {
  const dom = parse(
    '| **A** | B | C |\n| :--- | :---: | ---: |\n| a\\|b | [c](/url) | $x$ |\n| d |',
  )
  const table = dom.querySelector('table')
  assert.equal(table.rows.length, 3)
  assert.equal(table.rows[2].cells.length, 3)
  assert.deepEqual(
    [...table.rows[0].cells].map((c) => c.style.textAlign),
    ['left', 'center', 'right'],
  )
  const md = serialize(dom)
  const again = parse(md)
  assert.equal(again.querySelector('th strong').textContent, 'A')
  assert.equal(again.querySelector('td').textContent, 'a|b')
  assert.equal(again.querySelector('td a').getAttribute('href'), '/url')
  assert.equal(again.querySelector('td .fo-math').dataset.latex, 'x')
  assert.equal(serialize(again), md)
})

test('table insertion, navigation, resizing, exit and undo', () => {
  const root = mount('')
  editor.execute('table')
  const table = $('table')
  assert.equal(table.rows.length, 3)
  const selected = () => window.getSelection().anchorNode
  assert.equal(selected(), $('th'))
  press(root, 'Tab')
  assert.equal(selected(), table.rows[0].cells[1])
  press(root, 'Enter')
  assert.equal(selected(), table.rows[1].cells[1])
  editor.execute('addColumn')
  assert.equal(table.rows[0].cells.length, 4)
  editor.execute('deleteColumn')
  editor.execute('addRow')
  assert.equal(table.rows.length, 4)
  editor.execute('deleteRow')
  select(table.rows[2].cells[2], 'start')
  press(root, 'Tab')
  assert.equal(selected(), table.rows[3].cells[0])
  press(root, 'Escape')
  assert.equal(selected(), root)
  assert.equal(root.lastChild, table)
  assert.equal(window.getSelection().anchorOffset, 1)
  editor.execute('undo')
  assert.equal($('table').rows.length, 3)
  editor.execute('deleteTable')
  assert.equal(editor.value, '')
  editor.execute('undo')
  assert.equal(parse(editor.value).querySelector('table').rows.length, 3)
})

test('beforeinput exits an empty list item without joining or renumbering its neighbors', () => {
  const content = mount('')
  for (const inputType of ['deleteContentBackward', 'deleteContentForward']) {
    editor.value = '4. first\n5.\n6. last'
    select($('li:nth-child(2)'), 'start')
    const event = new window.InputEvent('beforeinput', { inputType, cancelable: true })
    content.dispatchEvent(event)
    assert.ok(event.defaultPrevented)
    assert.equal(content.children.length, 3)
    assert.equal(content.children[1].outerHTML, '<p><br></p>')
    assert.equal(window.getSelection().anchorNode, content.children[1])
    // The serializer can alternate "." and ")" to keep adjacent lists distinct.
    const lists = parse(editor.value).querySelectorAll('ol')
    assert.deepEqual(
      Array.from(lists, (list) => [list.start, list.textContent]),
      [
        [4, 'first'],
        [6, 'last'],
      ],
    )
    editor.execute('undo')
    assert.equal($('ol').children.length, 3)
    assert.equal(window.getSelection().anchorNode, $('li:nth-child(2)'))
  }
})

test('an empty formatted line takes precedence over deleting an adjacent custom block', () => {
  const content = mount('<!-- idea -->\n\n#', { blocks: [{ ...fields, deletable: true }] })
  select($('h1'), 'start')
  press(content, 'Backspace')
  assert.ok($('.field-label'))
  assert.equal(content.lastElementChild.outerHTML, '<p><br></p>')
  assert.equal(window.getSelection().anchorNode, content.lastElementChild)
})

test('deletion leaves selections, populated blocks and table cells to native editing', () => {
  const content = mount('- **text**\n- ![alt](x.png)\n- $x$\n\n| A |\n| - |\n| |')
  for (const line of content.querySelectorAll('li,td')) {
    select(line, 'start')
    const e = new window.KeyboardEvent('keydown', { key: 'Delete', cancelable: true })
    content.dispatchEvent(e)
    assert.ok(!e.defaultPrevented)
  }
  select($('strong'))
  const e = new window.KeyboardEvent('keydown', { key: 'Backspace', cancelable: true })
  content.dispatchEvent(e)
  assert.ok(!e.defaultPrevented)
})

test('insert above or left, keep alignment, and undo full table deletion without a toolbar', () => {
  mount('| A | B |\n| - | -: |\n| a | b |', { toolbar: false })
  select($('td:last-child'), 'start')
  editor.execute('addRowAbove')
  assert.equal($('table').rows[2].textContent, 'ab')
  assert.equal(window.getSelection().anchorNode, $('td:last-child'))
  assert.equal($('td:last-child').style.textAlign, 'right')
  editor.execute('addColumnLeft')
  assert.deepEqual(
    Array.from($('table').rows[0].cells, (c) => c.textContent),
    ['A', '', 'B'],
  )
  assert.equal($('th:last-child').style.textAlign, 'right')
  assert.equal(window.getSelection().anchorNode, $('td:nth-child(2)'))
  const value = editor.value
  editor.execute('deleteTable')
  assert.equal(editor.value, '')
  assert.equal(window.getSelection().anchorNode, $('p'))
  editor.execute('undo')
  assert.equal(editor.value, value)
  assert.equal(window.getSelection().anchorNode, $('td:nth-child(2)'))
})
