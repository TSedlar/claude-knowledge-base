export type Table = { header: string[]; rows: string[][] }
type Block = { kind: 'markdown'; markdown: string } | ({ kind: 'table'; markdown: string } & Table)

export const COLUMN_GAP = 2
/** Cells a table's frame takes: a border and a space on each side. */
export const FRAME_COLUMNS = 4
const LONGEST_WHOLE_WORD = 12
const GRID_CELLS_PER_COLUMN = 3
const GRID_CELLS_AT_END = 1
const FENCE = /^\s*(```|~~~)/
const DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
const COLUMN_EDGE = /(?<!\\)\|/
const LINK = /!?\[([^\]]*)\]\([^)]*\)/g
const MARKS = /\*\*|__|`/g
const BLOCK_START = /^(?:[-+*>]|#{1,6}|\d+[.)])(?=\s|$)|^[-*_]{3,}$/

export const plainOf = (cell: string): string => cell.replace(LINK, '$1').replace(MARKS, '')

/** A cell holds only inline Markdown, so what would start a list or a heading on its own line is escaped. */
export const inlineOf = (cell: string): string => cell.replace(BLOCK_START, start => `${start.slice(0, -1)}\\${start.slice(-1)}`)

const cellsOf = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(COLUMN_EDGE)
    .map(cell => cell.trim().replaceAll('\\|', '|'))

const tableAt = (lines: readonly string[], start: number): string[] => {
  const [header = '', divider = ''] = lines.slice(start, start + 2)
  const isTable = header.includes('|') && DIVIDER.test(divider) && cellsOf(header).length === cellsOf(divider).length

  if (!isTable) {
    return []
  }

  const end = lines.findIndex((line, index) => index > start + 1 && !line.includes('|'))

  return lines.slice(start, end === -1 ? undefined : end)
}

const tableBlock = (lines: readonly string[]): Block => {
  const [header = [], , ...rows] = lines.map(cellsOf)

  return { kind: 'table', markdown: lines.join('\n'), header, rows: rows.map(row => header.map((_, column) => row[column] ?? '')) }
}

export const blocksOf = (body: string): Block[] => {
  const lines = body.split(/\r?\n/)
  const blocks: Block[] = []
  let text: string[] = []
  let isCode = false

  const endText = (): void => {
    const markdown = text.join('\n').trim()
    text = []

    if (markdown !== '') {
      blocks.push({ kind: 'markdown', markdown })
    }
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const table = isCode ? [] : tableAt(lines, index)
    isCode = FENCE.test(line) ? !isCode : isCode

    if (table.length > 0) {
      endText()
      blocks.push(tableBlock(table))
      index += table.length - 1
    } else {
      text.push(line)
    }
  }

  endText()

  return blocks
}

const widestOf = ({ header, rows }: Table, measure: (cell: string) => number): number[] =>
  header.map((title, column) => Math.max(1, ...[title, ...rows.map(row => row[column] ?? '')].map(cell => measure(plainOf(cell)))))

const naturalWidths = (table: Table): number[] => widestOf(table, cell => cell.length)

const wholeWordWidths = (table: Table): number[] =>
  widestOf(table, cell => Math.max(0, ...cell.split(/\s+/).map(word => word.length).filter(length => length <= LONGEST_WHOLE_WORD)))

const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0)

export const fitsIn = (table: Table, columns: number): boolean =>
  sum(naturalWidths(table)) + table.header.length * GRID_CELLS_PER_COLUMN + GRID_CELLS_AT_END <= columns

/**
 * Columns narrower than an equal share keep their width, and the others split what those leave.
 * A column also keeps its short words whole, when there is room for that in all of them.
 */
export const columnWidths = (table: Table, columns: number): number[] => {
  const natural = naturalWidths(table)
  const words = wholeWordWidths(table)
  const room = columns - COLUMN_GAP * (natural.length - 1)
  const least = sum(words) <= room ? words : natural.map(() => 1)
  const narrowestFirst = natural.map((_, index) => index).sort((a, b) => (natural[a] ?? 0) - (natural[b] ?? 0))
  const widths = [...least]

  for (const [place, column] of narrowestFirst.entries()) {
    const taken = sum(narrowestFirst.slice(0, place).map(one => widths[one] ?? 0))
    const kept = sum(narrowestFirst.slice(place + 1).map(one => least[one] ?? 0))
    const share = Math.min(Math.floor((room - taken) / (natural.length - place)), room - taken - kept)
    widths[column] = Math.max(least[column] ?? 1, Math.min(natural[column] ?? 1, share))
  }

  return widths
}
