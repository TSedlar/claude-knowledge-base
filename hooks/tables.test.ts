import { expect, test } from 'claude-code/testing'

import { blocksOf, columnWidths, fitsIn } from './tables'

const TABLE = ['| For | Read |', '| --- | :-: |', '| Creating \\| changing an **order** | `Orders` |', '| Refunds |'].join('\n')
const BODY = `# Shop\n\n${TABLE}\n\nAfter.\n\n\`\`\`\n${TABLE}\n\`\`\`\n`

test('a body splits into its tables and the Markdown around them, but not inside a code block', () => {
  const blocks = blocksOf(BODY)

  expect(blocks.map(({ kind }) => kind)).toEqual(['markdown', 'table', 'markdown'])
  expect(blocks[1]).toMatchObject({
    header: ['For', 'Read'],
    rows: [['Creating | changing an **order**', '`Orders`'], ['Refunds', '']],
    markdown: TABLE,
  })
  expect(blocks[2]).toMatchObject({ markdown: expect.stringContaining('| For | Read |') })
})

test('a line with pipes and no row of dashes under it is not a table', () => {
  expect(blocksOf('a | b\nc | d').map(({ kind }) => kind)).toEqual(['markdown'])
})

test('a table fits when its widest cells do, counted without their Markdown marks', () => {
  const table = { header: ['For', 'Read'], rows: [['**12345**', '[docs](https://example.com)']] }

  expect(fitsIn(table, 16)).toBe(true)
  expect(fitsIn(table, 15)).toBe(false)
})

test('narrow columns keep their width and wide ones share what is left', () => {
  const table = { header: ['ID', 'For', 'Read'], rows: [['1', 'x'.repeat(200), 'y'.repeat(90)]] }
  const widths = columnWidths(table, 84)

  expect(widths).toEqual([2, 39, 39])
  expect(columnWidths({ header: ['A', 'B'], rows: [['x'.repeat(50), 'y'.repeat(50)]] }, 1)).toEqual([1, 1])
})

test('a column keeps its short words whole when all of them can', () => {
  const table = { header: ['Area', 'Code'], rows: [['Validation and reporting', 'src/modules/validation/'.repeat(4)]] }

  expect(columnWidths(table, 18)).toEqual([10, 6])
  expect(columnWidths(table, 12)).toEqual([5, 5])
})
