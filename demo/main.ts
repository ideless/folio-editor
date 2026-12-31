import { MarkdownEditor } from '../src/index.js'
import '../src/style.css'
import './style.css'
import { setupArticle } from './article.js'
import { curve } from './curve.js'
import { canSync, pickFile, syncFile, type SyncStatus } from './file-sync.js'
import {
  Check,
  ChevronDown,
  CloudCheck,
  Copy,
  Download,
  FilePlus2,
  FileCheck,
  FolderOpen,
  FolderSync,
  Keyboard,
  Menu,
  Search,
  Type,
  FileText,
  Pencil,
  RotateCcw,
  RefreshCw,
  Save,
  TriangleAlert,
  Unlink,
  X,
  createElement,
} from 'lucide'

const sample = String.raw`# Normal distribution

In [probability theory](https://en.wikipedia.org/wiki/Probability_theory) and [statistics](https://en.wikipedia.org/wiki/Statistics), the **normal distribution**, also known as the **Gaussian distribution**, is a continuous [probability distribution](https://en.wikipedia.org/wiki/Probability_distribution) defined by its [mean](https://en.wikipedia.org/wiki/Mean) $\mu$ and [standard deviation](https://en.wikipedia.org/wiki/Standard_deviation) $\sigma$.

Its [probability density function](https://en.wikipedia.org/wiki/Probability_density_function) traces a symmetric, bell-shaped curve given by

$$
f(x) = \frac{1}{\sigma\sqrt{2\pi}} e^{-\frac{(x-\mu)^2}{2\sigma^2}}
$$

![Bell curve centered at the mean](normal.svg)

## The empirical rule

The **[68–95–99.7 rule](https://en.wikipedia.org/wiki/68–95–99.7_rule)** describes how observations cluster around the mean.

- About **68%** fall within one standard deviation of the mean.
- About **95%** fall within two standard deviations.
- About **99.7%** fall within three standard deviations.

## Standardization

To compare values across different normal distributions, subtract the mean and divide by the standard deviation.

$$
z = \frac{x-\mu}{\sigma}
$$

A positive [*z*-score](https://en.wikipedia.org/wiki/Standard_score) places the observation above the mean. A negative score places it below.

## Properties

The mean, [median](https://en.wikipedia.org/wiki/Median), and [mode](https://en.wikipedia.org/wiki/Mode_(statistics)) coincide at the peak of the curve. Increasing $\sigma$ spreads the curve out and lowers its peak. The total area under the curve remains equal to one.

## Applications

A normal distribution can describe the variation in repeated measurements of a fixed quantity. For example, small independent errors in a balance reading can combine to produce an approximately normal distribution of measured weights.

## See also

- [Central limit theorem](https://en.wikipedia.org/wiki/Central_limit_theorem)
- [Log-normal distribution](https://en.wikipedia.org/wiki/Log-normal_distribution)
- [Student’s t-distribution](https://en.wikipedia.org/wiki/Student%27s_t-distribution)
`
const graph = curve()
const $ = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector)!
const icon = (shape: Parameters<typeof createElement>[0], size = 17) =>
  createElement(shape, { width: size, height: size, 'stroke-width': 1.85, 'aria-hidden': 'true' })
for (const [selector, shape] of [
  ['#file', FileText],
  ['#show-appearance', Type],
  ['#shortcuts', Keyboard],
  ['#copy', Copy],
  ['#download', Download],
  ['#rename', Pencil],
  ['#new', FilePlus2],
  ['#open', FolderOpen],
  ['#sync-open', FolderSync],
  ['#sync-save', Save],
  ['#sync-stop', Unlink],
  ['#reset', RotateCcw],
  ['#help button', X],
] as const)
  $(selector).prepend(icon(shape, selector === '#shortcuts' ? 19 : 17))
$('#menu').append(icon(Menu, 23))
$('#search').prepend(icon(Search, 18))
$('#file').append(icon(ChevronDown, 15))
const key = 'folio.demo.v1'
const original = { name: 'Normal distribution.md', value: sample }
let note = original
let sync: ReturnType<typeof syncFile> | undefined
let syncStatus: SyncStatus | undefined
let stored = false
try {
  const data = JSON.parse(localStorage.getItem(key) ?? 'null')
  if (typeof data?.name === 'string' && typeof data?.value === 'string') note = data
} catch {}
const editor: MarkdownEditor = new MarkdownEditor($('#editor'), {
  value: note.value,
  resolveImage: (url) => (url === 'normal.svg' ? graph : url),
  onChange(value) {
    save(value)
    sync?.changed()
  },
})
const refreshContents = setupArticle(editor, notice)
const statusIcons = {
  'Saved locally': CloudCheck,
  'Session only': TriangleAlert,
  'File conflict': TriangleAlert,
  'Sync failed': TriangleAlert,
  'Saving…': RefreshCw,
  Synced: FileCheck,
}
function showStatus() {
  const saved = $('#saved')
  const text = syncStatus ?? (stored ? 'Saved locally' : 'Session only')
  if (saved.title === text) return
  const shape = statusIcons[text]
  saved.classList.toggle('warning', shape === TriangleAlert)
  saved.classList.toggle('syncing', !!syncStatus)
  saved.title = text
  saved.setAttribute('aria-label', text)
  saved.replaceChildren(
    icon(shape),
    Object.assign(document.createElement('span'), { textContent: text }),
  )
}
function save(value: string = editor.value) {
  note = { name: note.name, value }
  refreshContents()
  $('#name').textContent = note.name
  try {
    localStorage.setItem(key, JSON.stringify(note))
    stored = true
  } catch {
    stored = false
  }
  showStatus()
  const words =
    value
      .replace(/!\[.*?\]\(.*?\)|\$\$[\s\S]*?\$\$|\$[^$]+\$/g, ' ')
      .match(/[\p{Letter}\d]+(?:[.’-][\p{Letter}\d]+)*/gu)?.length ?? 0
  $('#stats').textContent = words + ' words  ·  ' + value.length + ' characters'
}
save(note.value)
let timeout: number
function notice(text: string) {
  $('#toast').textContent = text
  $('#toast').hidden = false
  clearTimeout(timeout)
  timeout = window.setTimeout(() => {
    $('#toast').hidden = true
  }, 2100)
}
const menu = $('.file-list')
function toggle(show: boolean) {
  $('#rename').hidden = !!sync
  $('#sync-open').hidden = $('#sync-save').hidden = !canSync || !!sync
  $('#sync-stop').hidden = !sync
  menu.hidden = !show
  $('#file').setAttribute('aria-expanded', String(show))
}
$('#file').onclick = () => toggle(!!menu.hidden)
document.addEventListener('click', (e) => {
  if (!$('#file').contains(e.target as Node)) toggle(false)
})
function name(input: string) {
  return input.trim().replace(/\.md$/i, '') + '.md'
}
$('#rename').onclick = () => {
  const input = prompt('Document name', note.name)
  if (input?.trim()) {
    note = { ...note, name: name(input) }
    save()
  }
}
async function disconnect() {
  if (sync && !(await sync.disconnect())) return false
  sync = undefined
  syncStatus = undefined
  showStatus()
  return true
}
async function replace(next: typeof note) {
  if (editor.value && !confirm('Replace this document? Export it first to keep a copy.')) return
  if (!(await disconnect())) return
  note = next
  editor.value = note.value
  editor.setMode('write')
  save(note.value)
  window.scrollTo(0, 0)
  if (!note.value) editor.focus()
  return true
}
$('#new').onclick = () => replace({ name: 'Untitled.md', value: '' })
$('#reset').onclick = () => replace(original)
const upload = $<HTMLInputElement>('#upload')
$('#open').onclick = () => upload.click()
upload.onchange = async () => {
  const file = upload.files?.[0]
  if (file) replace({ name: name(file.name), value: await file.text() })
  upload.value = ''
}
async function connect(saveAs: boolean) {
  const previous = note
  try {
    const { handle, value } = await pickFile(saveAs ? note.name : undefined)
    if (note !== previous || sync) return
    if (saveAs) {
      note = { name: handle.name, value: editor.value }
      save()
    } else if (!(await replace({ name: handle.name, value }))) return
    sync = syncFile(
      handle,
      value,
      () => editor.value,
      (markdown) => {
        editor.value = markdown
        save(markdown)
        notice('Updated from file')
      },
      (state) => {
        syncStatus = state
        if (state === 'File conflict' || state === 'Sync failed') {
          sync = undefined
          notice(
            state === 'File conflict'
              ? 'Both copies changed. Sync stopped. Export your edits to keep both.'
              : 'Sync stopped. Check file access or export your edits.',
          )
        }
        showStatus()
      },
    )
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'AbortError'))
      notice('Could not sync. Check file permissions.')
  }
}
$('#sync-open').onclick = () => connect(false)
$('#sync-save').onclick = () => connect(true)
$('#sync-stop').onclick = () => disconnect()
// A reference keeps the image data out of the paragraph in exported Markdown.
function portable() {
  const md = editor.value
  if (!md.includes('](normal.svg)')) return md
  return (
    md.replaceAll('](normal.svg)', '][folio-normal-curve]') +
    '\n\n[folio-normal-curve]: ' +
    graph +
    '\n'
  )
}
$('#download').onclick = () => {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([portable()], { type: 'text/markdown;charset=utf-8' }))
  a.download = note.name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
$('#copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(portable())
    $('#copy svg').replaceWith(icon(Check))
    notice('Markdown copied')
    setTimeout(() => $('#copy svg').replaceWith(icon(Copy)), 1800)
  } catch {
    editor.setMode('markdown')
    $<HTMLTextAreaElement>('.fo-source').select()
    notice('Press Ctrl+C or ⌘C to copy the selection')
  }
}
const help = $<HTMLDialogElement>('#help')
$('#shortcuts').onclick = () => help.showModal()
$('#help button').onclick = () => help.close()
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') toggle(false)
  if (e.key === '/' && (e.metaKey || e.ctrlKey)) {
    e.preventDefault()
    if (!document.querySelector('dialog[open]')) help.showModal()
  }
})
const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'
for (const [label, keys] of [
  ['Command menu', '\\'],
  ['Bold', mod + ' B'],
  ['Italic', mod + ' I'],
  ['Strikethrough', mod + ' Shift X'],
  ['Inline code', mod + ' E'],
  ['Link', mod + ' K'],
  ['Inline math', '$ / ' + mod + ' M'],
  ['Math container', mod + ' Shift M'],
  ['Heading 1–6', '#… Space'],
  ['Bullet or numbered list', '- / 1. Space'],
  ['Quote', '> Space'],
  ['Undo', mod + ' Z'],
  ['Redo', mod + ' Shift Z'],
  ['Keyboard shortcuts', mod + ' /'],
]) {
  const row = document.createElement('div')
  row.append(label)
  for (const key of keys.split(' ')) {
    const k = document.createElement('kbd')
    k.textContent = key
    row.append(k)
  }
  $('#keys').append(row)
}
