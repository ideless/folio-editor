import { closest, select } from './editing.js'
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

export function navigateTable(
  cell: HTMLTableCellElement,
  event: KeyboardEvent,
  edit: (action: () => void) => void,
) {
  const table = cell.closest('table')!
  const row = cell.parentElement as HTMLTableRowElement
  const backwards = event.shiftKey
  const direction = backwards ? -1 : 1
  if (!['Tab', 'Enter', 'Escape'].includes(event.key)) return
  event.preventDefault()
  if (event.key === 'Escape' || (event.key === 'Enter' && event.altKey)) {
    const next = table.nextElementSibling
    if (next?.matches('p,div:not(.fo-math,[data-fo-block]),h1,h2,h3,h4,h5,h6'))
      select(next, 'start')
    else
      edit(() => {
        const p = emptyParagraph()
        table.after(p)
        select(p, 'start')
      })
    return
  }
  const adjacent = table.rows[row.rowIndex + direction]
  const next =
    event.key === 'Tab'
      ? (row.cells[cell.cellIndex + direction] ??
        adjacent?.cells[backwards ? row.cells.length - 1 : 0])
      : adjacent?.cells[cell.cellIndex]
  if (next) select(next, 'start')
  else if (!backwards)
    edit(() => {
      const added = addTableRow(table, -1)
      select(added.cells[event.key === 'Tab' ? 0 : cell.cellIndex], 'start')
    })
}
