export type Section = { title: string; text: string }
type Outline = { opening: string; sections: Section[] }

/** A shorter body costs about as much as its index and the call to read from it. */
const MIN_INDEXED_CHARACTERS = 6_000
export const MAX_ANSWER_CHARACTERS = 60_000
const SUMMARY_CHARACTERS = 160
const TOPICS_CHARACTERS = 240
const FENCE = /^\s*(```|~~~)/
const HEADING = /^## +(.+?)\s*$/
const TOPIC = /^(?:### +(.+?)|\*\*([^*]+)\*\*)\s*$/
const NOT_PROSE = /^\s*(#|\||<|$)/

const quoted = (titles: readonly string[]): string => titles.map(title => `"${title}"`).join(', ')

const plain = (markdown: string): string => markdown.replace(/^\s*(?:[-*]|\d+\.)\s+/, '').replace(/\*\*/g, '').trim()

const shortened = (text: string, most: number): string =>
  text.length <= most ? text : `${text.slice(0, most).replace(/\s+\S*$/, '')}…`

const withoutCode = (text: string): string[] => {
  let isCode = false

  return text.split(/\r?\n/).filter(line => {
    const isFence = FENCE.test(line)
    isCode = isFence ? !isCode : isCode

    return !isFence && !isCode
  })
}

export const sectionsOf = (body: string): Outline => {
  const opening: string[] = []
  const sections: { title: string; lines: string[] }[] = []
  let isCode = false

  for (const line of body.split(/\r?\n/)) {
    isCode = FENCE.test(line) ? !isCode : isCode
    const title = isCode ? undefined : HEADING.exec(line)?.[1]

    if (title !== undefined) {
      sections.push({ title, lines: [] })
    }

    (sections.at(-1)?.lines ?? opening).push(line)
  }

  return {
    opening: opening.join('\n').trim(),
    sections: sections.map(({ title, lines }) => ({ title, text: lines.join('\n').trim() })),
  }
}

export const isIndexed = (body: string): boolean => body.length > MIN_INDEXED_CHARACTERS && sectionsOf(body).sections.length > 1

const topicsOf = (section: Section): string[] => [
  ...new Set(
    withoutCode(section.text).flatMap(line => {
      const [, heading, label] = TOPIC.exec(line) ?? []

      return heading ?? label ?? []
    }),
  ),
]

const lineFor = (section: Section, topics: readonly string[]): string => {
  const summary = plain(withoutCode(section.text).find(line => !NOT_PROSE.test(line) && !TOPIC.test(line)) ?? '')
  const covers = topics.length === 0 ? '' : ` Covers: ${shortened(topics.join(', '), TOPICS_CHARACTERS)}.`

  return `- "${section.title}" (${section.text.length.toLocaleString('en-US')} characters): ${shortened(summary, SUMMARY_CHARACTERS)}${covers}`
}

const keyOf = (title: string): string => title.replace(/^#+\s*/, '').trim().toLowerCase()

const sectionNamed = (sections: readonly Section[], asked: string): Section | undefined => {
  const key = keyOf(asked)

  if (key === '') {
    return undefined
  }

  return (
    sections.find(({ title }) => keyOf(title) === key) ??
    sections.find(({ title }) => keyOf(title).startsWith(key)) ??
    sections.find(({ title }) => keyOf(title).includes(key))
  )
}

export const hasSection = (body: string, asked: string): boolean => sectionNamed(sectionsOf(body).sections, asked) !== undefined

const sectionList = (sections: readonly Section[]): string => {
  const topics = sections.map(topicsOf)
  const isShared = (topic: string): boolean => topics.filter(one => one.includes(topic)).length > 1

  return sections.map((section, index) => lineFor(section, (topics[index] ?? []).filter(topic => !isShared(topic)))).join('\n')
}

/** Sections the author always includes are expected to say what the others hold, so those are listed by title alone. */
export const indexOf = (body: string, alwaysIncluded: readonly string[] = []): string => {
  const { opening, sections } = sectionsOf(body)
  const always = new Set(alwaysIncluded.map(title => sectionNamed(sections, title)).filter(section => section !== undefined))
  const rest = sections.filter(section => !always.has(section))

  return always.size === 0
    ? `${opening}\n\nSections:\n${sectionList(sections)}\n`
    : [opening, ...[...always].map(({ text }) => text), `Sections to read when needed: ${quoted(rest.map(({ title }) => title))}.`].join('\n\n')
}

export const readSections = (body: string, asked: readonly string[]): string => {
  const { sections } = sectionsOf(body)
  const found = [...new Set(asked.map(title => sectionNamed(sections, title)).filter(section => section !== undefined))]
  const unknown = asked.filter(title => sectionNamed(sections, title) === undefined)
  const parts: string[] = []
  const later: string[] = []
  let room = MAX_ANSWER_CHARACTERS

  for (const { title, text } of found) {
    if (text.length > room && parts.length > 0) {
      later.push(title)
      continue
    }

    parts.push(text.length > room ? `${text.slice(0, room)}\n\n"${title}" is cut short here. Read the rest in the file.` : text)
    room -= Math.min(text.length, room)
  }

  return [
    ...parts,
    ...(later.length > 0 ? [`Too long to add here, so ask for them next: ${quoted(later)}.`] : []),
    ...(unknown.length > 0 || asked.length === 0
      ? [`${unknown.length > 0 ? `No section is called ${quoted(unknown)}. ` : ''}The sections are: ${quoted(sections.map(({ title }) => title))}.`]
      : []),
  ].join('\n\n')
}
