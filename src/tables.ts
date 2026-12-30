import {
  after,
  atTextEdge,
  blockBoundary,
  blockEdge,
  closest,
  select,
  setRange,
  textEdge,
} from './editing.js'
import { addTableRow, emptyParagraph } from './markdown.js'
import type { Command } from './ui.js'

export function tableCell(node: Node) {
  return closest(node, 'td,th') as HTMLTableCellElement | null
}

export function crossesTable(range: Range) {
  if (range.collapsed) return false
  const cell = tableCell(range.startContainer)
  if (cell || tableCell(range.endContainer)) return cell !== tableCell(range.endContainer)
  const node = range.commonAncestorContainer
  if (!(node instanceof Element)) return false
  return Array.from(node.querySelectorAll('table')).some((table) => range.intersectsNode(table))
}

export function editTable(cell: HTMLTableCellElement, command: Command) {
  const table = cell.closest('table')!
  const row = cell.parentElement as HTMLTableRowElement
  const column = cell.cellIndex
  if (command === 'deleteTable' || (command === 'deleteColumn' && row.cells.length === 1)) {
    const p = emptyParagraph()
    table.replaceWith(p)
    select(p, 'start')
  } else if (command === 'addRow' || command === 'addRowAbove') {
    // Body indices exclude the header, so rowIndex points just below this row.
    const index = row.rowIndex - (command === 'addRowAbove' ? 1 : 0)
    select(addTableRow(table, index).cells[column], 'start')
  } else if (command === 'deleteRow') {
    if (!row.rowIndex) return
    const index = row.rowIndex
    row.remove()
    select(table.rows[Math.min(index, table.rows.length - 1)].cells[column], 'start')
  } else if (command === 'addColumn' || command === 'addColumnLeft') {
    const index = column + (command === 'addColumn' ? 1 : 0)
    for (const r of table.rows) {
      const next = document.createElement(r.rowIndex ? 'td' : 'th')
      if (!r.rowIndex) next.scope = 'col'
      next.append(document.createElement('br'))
      r.insertBefore(next, r.cells.item(index))
    }
    select(row.cells[index], 'start')
  } else if (command === 'deleteColumn') {
    for (const r of table.rows) r.deleteCell(column)
    select(row.cells[Math.min(column, row.cells.length - 1)], 'start')
  }
}

function lastCell(table: HTMLTableElement) {
  const row = table.rows[table.rows.length - 1]
  return row.cells[row.cells.length - 1]
}

export function enterTable(table: HTMLTableElement, fromEnd: boolean) {
  setRange(textEdge(fromEnd ? lastCell(table) : table.rows[0].cells[0], fromEnd))
}

function adjacentCell(cell: HTMLTableCellElement, backwards: boolean, vertical: boolean) {
  const row = cell.parentElement as HTMLTableRowElement
  const direction = backwards ? -1 : 1
  const adjacent = cell.closest('table')!.rows[row.rowIndex + direction]
  if (vertical) return adjacent?.cells[cell.cellIndex]
  return (
    row.cells[cell.cellIndex + direction] ?? adjacent?.cells[backwards ? row.cells.length - 1 : 0]
  )
}

function moveByLine(
  cell: HTMLTableCellElement,
  next: HTMLTableCellElement | undefined,
  up: boolean,
) {
  const selection = window.getSelection()!
  if (!selection.modify || !cell.contains(selection.focusNode)) return
  const direction = up ? 'backward' : 'forward'
  const row = cell.parentElement as HTMLTableRowElement

  // Native line movement handles wrapping and remembers the preferred x position
  // through short or empty cells. Some browsers visit cells in reading order,
  // so skip intervening cells as paragraphs until we reach the same column.
  for (let i = 0; i < row.cells.length; i++) {
    const { focusNode, focusOffset } = selection
    selection.modify('move', direction, i === 0 ? 'line' : 'paragraph')
    if (selection.focusNode === focusNode && selection.focusOffset === focusOffset) break
    const landed = selection.focusNode && tableCell(selection.focusNode)
    if (!landed) break
    if (landed === cell || landed === next) return landed
    if (!next || (landed.parentElement !== row && landed.parentElement !== next.parentElement))
      break
  }
}

// Remember the column only while the selection is still at this exact boundary.
const verticalExits = new WeakMap<Range, Range>()

export function navigateTable(
  cell: HTMLTableCellElement | null,
  range: Range,
  event: KeyboardEvent,
  edit: (action: () => void) => void,
) {
  if (event.key.startsWith('Arrow')) {
    if (!range.collapsed || event.shiftKey || event.altKey) return
    const vertical = event.key === 'ArrowUp' || event.key === 'ArrowDown'
    const backwards = event.key === 'ArrowLeft' || event.key === 'ArrowUp'
    if (!cell) {
      if (!vertical) return
      const boundary = blockBoundary(range)
      const table = backwards ? boundary?.left : boundary?.right
      if (!(table instanceof window.HTMLTableElement)) return
      event.preventDefault()
      const selection = window.getSelection()!
      const previous = selection.rangeCount && verticalExits.get(selection.getRangeAt(0))
      if (previous && table.contains(previous.startContainer)) setRange(previous)
      else enterTable(table, backwards)
      return
    }
    if (!vertical && !atTextEdge(range, cell, backwards)) return
    event.preventDefault()
    const next = adjacentCell(cell, backwards, vertical)
    const landed = vertical && moveByLine(cell, next, backwards)
    const target = landed || next
    if (target) {
      if (!landed) setRange(textEdge(target, backwards))
      target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    } else {
      const edge = blockEdge(cell.closest('table')!, backwards ? 'before' : 'after')
      if (vertical) verticalExits.set(edge, range)
      setRange(edge)
    }
    return
  }
  if (!cell || !['Tab', 'Enter', 'Escape'].includes(event.key)) return
  const table = cell.closest('table')!
  event.preventDefault()
  if (event.key === 'Escape' || (event.key === 'Enter' && event.altKey)) {
    after(table)
    return
  }
  const next = adjacentCell(cell, event.shiftKey, event.key === 'Enter')
  if (next) select(next, 'start')
  else if (!event.shiftKey)
    edit(() => {
      const added = addTableRow(table, -1)
      select(added.cells[event.key === 'Tab' ? 0 : cell.cellIndex], 'start')
    })
}
