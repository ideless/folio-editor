import { after, atTextEdge, blockEdge, closest, select, setRange, textEdge } from './editing.js'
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

export function navigateTable(
  cell: HTMLTableCellElement,
  range: Range,
  event: KeyboardEvent,
  edit: (action: () => void) => void,
) {
  if (event.key.startsWith('Arrow')) {
    if (!range.collapsed || event.shiftKey || event.altKey) return
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    const backwards = event.key === 'ArrowLeft'
    if (!atTextEdge(range, cell, backwards)) return
    event.preventDefault()
    const target = adjacentCell(cell, backwards, false)
    if (target) {
      setRange(textEdge(target, backwards))
      target.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    } else {
      const edge = blockEdge(cell.closest('table')!, backwards ? 'before' : 'after')
      setRange(edge)
    }
    return
  }
  if (!['Tab', 'Enter', 'Escape'].includes(event.key)) return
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
