import { expect, test } from 'claude-code/testing'

import { indexOf, isIndexed, MAX_ANSWER_CHARACTERS, readSections, sectionsOf } from './sections'

const FILLER = 'word '.repeat(1_500)
const BODY = `# Shop

A guide to the shop.

## Orders (orders, orders-api)

\`\`\`sh
## not a heading
\`\`\`

| a | b |
| --- | --- |

- Takes **every** order.

### Key rules

**Late orders**

${FILLER}

## Billing

Sends the invoices.

### Key rules

Never twice.

## Billing archive

Old invoices.
`

test('a body splits at its ## headings, not at lines inside a code block', () => {
  const { opening, sections } = sectionsOf(BODY)

  expect(opening).toBe('# Shop\n\nA guide to the shop.')
  expect(sections.map(({ title }) => title)).toEqual(['Orders (orders, orders-api)', 'Billing', 'Billing archive'])
  expect(sections[0]?.text).toContain('## not a heading')
  expect(sections[1]?.text).toBe('## Billing\n\nSends the invoices.\n\n### Key rules\n\nNever twice.')
})

test('the index says what each section holds and leaves the text out', () => {
  const index = indexOf(BODY)

  expect(index).toContain('A guide to the shop.')
  expect(index).toMatch(/- "Orders \(orders, orders-api\)" \([\d,]+ characters\): Takes every order\. Covers: Late orders\./)
  expect(index).toMatch(/- "Billing" \(\d+ characters\): Sends the invoices\.\n/)
  expect(index).not.toContain('Key rules')
  expect(index).not.toContain('word word')
})

test('sections the author always includes come in full, with the titles of the rest', () => {
  const index = indexOf(BODY, ['billing', 'Refunds'])

  expect(index).toContain('A guide to the shop.')
  expect(index).toContain('Never twice.')
  expect(index).toContain('Sections to read when needed: "Orders (orders, orders-api)", "Billing archive".')
  expect(index).not.toContain('word word')
  expect(indexOf(BODY, ['Refunds'])).toBe(indexOf(BODY))
})

test('only a long body with sections is worth an index', () => {
  expect(isIndexed(BODY)).toBe(true)
  expect(isIndexed('# Shop\n\n## Orders\n\nShort.')).toBe(false)
  expect(isIndexed(`# Shop\n\n${FILLER}`)).toBe(false)
})

test('sections are found by title, by its start in any case, and an unknown one lists the titles', () => {
  expect(readSections(BODY, ['Billing'])).toBe(sectionsOf(BODY).sections[1]?.text)
  expect(readSections(BODY, ['orders'])).toContain('Late orders')
  expect(readSections(BODY, ['## billing archive', 'Billing Archive'])).toBe('## Billing archive\n\nOld invoices.')

  const answer = readSections(BODY, ['Billing', 'Refunds'])
  expect(answer).toContain('Sends the invoices.')
  expect(answer).toContain('No section is called "Refunds". The sections are: "Orders (orders, orders-api)", "Billing", "Billing archive".')
})

test('an answer that would be too long names what to ask for next', () => {
  const long = 'x'.repeat(MAX_ANSWER_CHARACTERS - 100)
  const answer = readSections(`## One\n\n${long}\n\n## Two\n\n${long}`, ['One', 'Two'])

  expect(answer.length).toBeLessThan(MAX_ANSWER_CHARACTERS + 200)
  expect(answer).toContain('Too long to add here, so ask for them next: "Two".')

  const huge = readSections(`## One\n\n${long}${long}`, ['One'])
  expect(huge.length).toBeLessThan(MAX_ANSWER_CHARACTERS + 200)
  expect(huge).toContain('"One" is cut short here.')
})
