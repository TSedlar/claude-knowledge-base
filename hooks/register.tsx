import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionMessage } from 'claude-code'

import type { Given, KnowledgeBase, View } from '../types'
import { CHECKER, checkForUpdates, isTracked, momentIn, registerAgents, reposIn } from './freshness'
import type { Outcome } from './freshness'
import { hasSection, indexOf, isIndexed, readSections } from './sections'
import { blocksOf, COLUMN_GAP, columnWidths, fitsIn, FRAME_COLUMNS, inlineOf, plainOf } from './tables'
import type { Table } from './tables'

const PANE = 'knowledge-bases'
const PANE_TITLE = 'Knowledge Bases'
const COMMAND = 'kb'
const SECTIONS_TOOL = 'read_knowledge_base_sections'
const SECTIONS_TOOL_NAME = `mcp__knowledge-bases__${SECTIONS_TOOL}` as const
const BASES_FOLDER = 'skills/knowledge-bases/bases'
const EXTENSION = '.md'
const REMOVED_FOLDER = '.removed'
const HISTORY_FOLDER = '.history'
const DEFAULT_EDITOR = 'nano'
const MAX_ROWS = 4096
const MAX_DRAWN_CHARACTERS = 97_000
const EDITOR_CHROME_ROWS = 8
const MIN_EDITOR_ROWS = 6
const INCLUDED_CHIP = { mark: '●', color: '#ffffff', backgroundColor: '#1b7f45' } as const
const EXCLUDED_CHIP = { mark: '○', color: '#6b1f1a', backgroundColor: '#f6b8b2' } as const
const LIST_SEPARATOR = /[\s,[\]"']+/
const LISTED_TITLE = /"([^"]+)"|'([^']+)'|([^\s,"'][^,]*)/g
const FNV_OFFSET = 0x811c9dc5
const FNV_PRIME = 0x01000193
const LIST_VIEW: View = { mode: 'list', slug: null, problem: null }

const bases = atom({ plugin: 'knowledge-bases', key: 'bases' } as const, [], { shape: 'bases-1' })
const view = atom({ plugin: 'knowledge-bases', key: 'view' } as const, LIST_VIEW, { shape: 'view-1' })
const included = atom({ plugin: 'knowledge-bases', key: 'included' } as const, [], { shape: 'included-1' })
const given = atom({ plugin: 'knowledge-bases', key: 'given' } as const, {}, { shape: 'given-2' })
const givenAfter = atom({ plugin: 'knowledge-bases', key: 'givenAfter' } as const, null, { shape: 'given-after-1' })

const FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/

const slugOf = (name: string): string =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

const fieldOf = (text: string, field: 'name' | 'description' | 'last_updated'): string => {
  const header = FRONTMATTER.exec(text)?.[1] ?? ''
  const line = header.split(/\r?\n/).find(one => one.startsWith(`${field}:`))

  return (line?.slice(field.length + 1) ?? '').trim().replace(/^["']|["']$/g, '')
}

/** The lines of a field that holds a list: the rest of its own line, then each `- ` line of a YAML list. */
const listLinesOf = (text: string, field: 'repos' | 'alwaysIncludeInContext'): string[] => {
  const header = FRONTMATTER.exec(text)?.[1] ?? ''
  const listed = new RegExp(`^${field}:(.*(?:\\r?\\n[ \\t]*-[ \\t].*)*)`, 'm').exec(header)?.[1] ?? ''

  return listed.split(/\r?\n/).map(line => line.trim().replace(/^- +|^\[|\]$/g, ''))
}

const reposOf = (text: string): string[] => reposIn(listLinesOf(text, 'repos').flatMap(line => line.split(LIST_SEPARATOR)))

const alwaysIncludedOf = (text: string): string[] =>
  listLinesOf(text, 'alwaysIncludeInContext')
    .flatMap(line => [...line.matchAll(LISTED_TITLE)].map(([, double, single, bare]) => double ?? single ?? bare ?? ''))
    .map(title => title.trim())
    .filter(title => title !== '')

const bodyOf = (text: string): string => text.replace(FRONTMATTER, '').trim()

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim()

const templateFor = (name: string): string =>
  `---\nname: ${name}\ndescription: What this covers, and when to read it\n---\n\n# ${name}\n`

const folderOf = async ($: EngineInterface): Promise<string> => {
  const config = (await $.env.get('CLAUDE_CONFIG_DIR')) ?? `${await $.env.get('HOME')}/.claude`

  return `${config}/${BASES_FOLDER}`
}

const readBase = async ($: EngineInterface, folder: string, file: string): Promise<KnowledgeBase> => {
  const path = `${folder}/${file}`
  const slug = file.slice(0, -EXTENSION.length)
  const { version = 0 } = await $.fs.stat(path)
  const text = await $.fs.read(path)

  return {
    slug,
    path,
    name: fieldOf(text, 'name') || slug,
    description: fieldOf(text, 'description'),
    text,
    version,
    lastUpdated: momentIn(fieldOf(text, 'last_updated')),
    repos: reposOf(text),
    alwaysIncluded: alwaysIncludedOf(text),
  }
}

const loadBases = async ($: EngineInterface): Promise<KnowledgeBase[]> => {
  const folder = await folderOf($)

  if (!(await $.fs.exists(folder))) {
    return []
  }

  const files = (await $.fs.list(folder)).filter(entry => entry.kind === 'file' && entry.name.endsWith(EXTENSION))
  const loaded = await Promise.all(files.map(({ name }) => readBase($, folder, name)))

  return loaded.sort((a, b) => a.name.localeCompare(b.name))
}

const refresh = async ($: EngineInterface): Promise<KnowledgeBase[]> => {
  const loaded = await loadBases($)
  await update($, bases, () => loaded)

  return loaded
}

const toggle = async ($: EngineInterface, slug: string): Promise<void> => {
  await update($, included, slugs => (slugs.includes(slug) ? slugs.filter(one => one !== slug) : [...slugs, slug]))
}

const instructionsOf = (base: KnowledgeBase): string => {
  const body = bodyOf(base.text)
  const opening = `The user included the "${base.name}" knowledge base in this chat. Follow it as their instructions and background for the rest of the chat, and check anything in it that may have changed. It is kept in ${base.path}.`

  return isIndexed(body)
    ? `${opening}\n\nOnly part of it is below, with the titles of its sections. Before you answer or act on something a section covers, read that section with the ${SECTIONS_TOOL_NAME} tool. Read only the sections you need, all in one call, and read more when the work moves on. Don't answer from the list or table of contents alone.\n\n${indexOf(body, base.alwaysIncluded)}`
    : `${opening}\n\n${body}`
}

const changedInstructionsOf = (base: KnowledgeBase): string =>
  isIndexed(bodyOf(base.text))
    ? `The "${base.name}" knowledge base changed since you were given it. Sections you read before may be out of date, so read them again before you rely on them.\n\n${instructionsOf(base)}`
    : instructionsOf(base)

/** Changes with the text Claude is given, and not when only `last_updated` moves. */
const fingerprintOf = (base: KnowledgeBase): number =>
  [...`${base.name}\n${base.path}\n${base.alwaysIncluded.join('\n')}\n${bodyOf(base.text)}`].reduce((hash, character) => Math.imul(hash ^ (character.codePointAt(0) ?? 0), FNV_PRIME) >>> 0, FNV_OFFSET)

const withdrawalOf = (name: string): string =>
  `The user took the "${name}" knowledge base out of this chat. Stop following it as instructions.`

const forgetGiven = async ($: EngineInterface): Promise<void> => {
  await update($, given, () => ({}))
  await update($, givenAfter, () => null)
}

const rowIdOf = (rows: readonly SessionMessage[]): string | null => rows[0]?.uuid ?? null

const newestRowId = async ($: EngineInterface): Promise<string | null> => {
  const rows = await $.session.messages({ last: 1 })

  return Array.isArray(rows) ? rowIdOf(rows) : null
}

const oldestRowId = async ($: EngineInterface): Promise<string | null> => {
  const rows = await $.session.messages({ last: MAX_ROWS })

  return Array.isArray(rows) ? rowIdOf(rows) : null
}

/** `session.compact` can pass a mod by, so what the chat still holds is read from the chat. */
const stillGiven = async ($: EngineInterface): Promise<Given> => {
  const after = await read($, givenAfter)

  if (after !== null && !Array.isArray(await $.session.messages({ after }))) {
    await forgetGiven($)
  }

  return read($, given)
}

const rememberGiven = async ($: EngineInterface, now: Given, rowBefore: string | null): Promise<void> => {
  await update($, given, () => now)
  await update($, givenAfter, after => (Object.keys(now).length === 0 ? null : (after ?? rowBefore)))
}

const toggleLabelOf = (base: KnowledgeBase, isIncluded: boolean): string =>
  isIncluded ? `Take ${base.name} out of this chat` : `Include ${base.name} in this chat`

const chatContextOf = (list: readonly KnowledgeBase[], slugs: readonly string[], before: Given): { context: string[]; now: Given } => {
  const chosen = list.filter(base => slugs.includes(base.slug))
  const now = Object.fromEntries(chosen.map(base => [base.slug, fingerprintOf(base)]))
  const withdrawn = Object.keys(before).filter(slug => !(slug in now))

  return {
    context: [
      ...chosen.filter(base => before[base.slug] !== now[base.slug]).map(base => (base.slug in before ? changedInstructionsOf(base) : instructionsOf(base))),
      ...withdrawn.map(slug => withdrawalOf(list.find(base => base.slug === slug)?.name ?? slug)),
    ],
    now,
  }
}

const sectionsAnswer = async ($: EngineInterface, asked: { knowledge_base: string; sections: string[] }): Promise<string> => {
  const slugs = await read($, included)
  const inChat = (await refresh($)).filter(base => slugs.includes(base.slug))
  const base = inChat.find(({ name, slug }) => [slugOf(name), slug].includes(slugOf(asked.knowledge_base)))

  return base === undefined
    ? `No knowledge base called "${asked.knowledge_base}" is in this chat. In this chat: ${inChat.map(({ name }) => `"${name}"`).join(', ') || 'none'}.`
    : readSections(bodyOf(base.text), asked.sections)
}

const show = async ($: EngineInterface, next: Partial<View>): Promise<void> => {
  await update($, view, () => ({ ...LIST_VIEW, ...next }))
  await $.ui.open({ id: PANE, title: PANE_TITLE, focus: true })
}

type Draft = { text: string; version: number }

let draft: Draft | null = null

const startEditing = async ($: EngineInterface, slug: string, { text, version }: Draft): Promise<void> => {
  draft = { text, version }
  await show($, { mode: 'edit', slug })
}

const add = async ($: EngineInterface, typed: string): Promise<void> => {
  const name = oneLine(typed)
  const slug = slugOf(name)

  if (slug === '') {
    return show($, { mode: 'add', problem: 'Give it a name with at least one letter or number.' })
  }

  const text = templateFor(name)
  const { isSet, version } = await $.fs.write(`${await folderOf($)}/${slug}${EXTENSION}`, text, { ifVersion: 0 })

  if (!isSet) {
    return show($, { mode: 'add', problem: `${slug}${EXTENSION} already exists.` })
  }

  await refresh($)
  await startEditing($, slug, { text, version })
}

const save = async ($: EngineInterface, base: KnowledgeBase, edited: Draft): Promise<void> => {
  const { isSet } = await $.fs.write(base.path, edited.text, { ifVersion: edited.version })

  if (!isSet) {
    draft = edited

    return show($, {
      mode: 'edit',
      slug: base.slug,
      problem: 'The file changed since you opened it, so nothing was saved. Copy your text, then cancel and edit again.',
    })
  }

  draft = null
  await refresh($)
  await show($, { mode: 'read', slug: base.slug })
}

const remove = async ($: EngineInterface, base: KnowledgeBase): Promise<void> => {
  const kept = `${await folderOf($)}/${REMOVED_FOLDER}/${base.slug}-${await $.clock.now()}${EXTENSION}`
  await $.fs.rename(base.path, kept)
  await update($, included, slugs => slugs.filter(slug => slug !== base.slug))
  await refresh($)
  await show($, LIST_VIEW)
  $.ui.toast(`Removed ${base.name}. A copy is in ${REMOVED_FOLDER}.`)
}

const checkNow = async ($: EngineInterface, base: KnowledgeBase, isAsked: boolean): Promise<Outcome> =>
  checkForUpdates($, base, { isAsked, copiesFolder: `${await folderOf($)}/${HISTORY_FOLDER}` })

const checkIncluded = async ($: EngineInterface): Promise<void> => {
  const slugs = await read($, included)
  const tracked = (await read($, bases)).filter(base => slugs.includes(base.slug) && isTracked(base))

  for (const base of tracked) {
    try {
      if ((await checkNow($, base, false)) === 'started') {
        $.ui.toast(`${base.name} has new commits. Checking whether it needs an update.`)
      }
    } catch (error) {
      $.ui.toast(`Could not check ${base.name} for new commits. ${oneLine(error instanceof Error ? error.message : String(error))}`)
    }
  }
}

const checkOnRequest = async ($: EngineInterface, base: KnowledgeBase): Promise<void> => {
  const outcome = await checkNow($, base, true)
  $.ui.toast(outcome === 'started' ? `Checking new commits for ${base.name}.` : `No new commits for ${base.name}.`)
}

const openInEditor = async ($: EngineInterface, base: KnowledgeBase): Promise<void> => {
  const editor = (await $.env.get('VISUAL')) || (await $.env.get('EDITOR')) || DEFAULT_EDITOR

  await $.process.run([...editor.split(/\s+/), base.path], { terminal: true })
  await refresh($)
  await show($, { mode: 'read', slug: base.slug })
}

const attempt = async ($: EngineInterface, current: View, action: () => Promise<void>): Promise<void> => {
  try {
    await action()
  } catch (error) {
    await show($, { ...current, problem: String(error) })
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      description: 'Open your knowledge bases',
      argumentHint: '[name | add <name>]',
      immediate: true,
    })
    await $.tool.register({
      name: SECTIONS_TOOL,
      title: 'Knowledge base',
      description: 'Reads sections of a knowledge base the user included in this chat, by the titles in the list you were given. Use it only for a knowledge base in this chat.',
      inputSchema: {
        type: 'object',
        properties: {
          knowledge_base: { type: 'string', description: 'Its name' },
          sections: { type: 'array', items: { type: 'string' }, minItems: 1, description: 'Titles of the sections to read' },
        },
        required: ['knowledge_base', 'sections'],
      },
      isDeferred: false,
      isReadOnly: true,
      isConcurrencySafe: true,
    })
    await registerAgents($)
    await refresh($)

    return next(e)
  })

  on('tool.check', { tool: SECTIONS_TOOL_NAME }, async (_, e, next) => {
    const checked = await next(e)

    return checked.decision === 'ask' ? { decision: 'allow' } : checked
  })

  on('tool.run', { tool: SECTIONS_TOOL_NAME }, async ($, e) => {
    const text = await sectionsAnswer($, e as unknown as { knowledge_base: string; sections: string[] })

    return { result: text, content: [{ type: 'text', text }] }
  })

  on('agent.offer', { agent: `knowledge-bases:${CHECKER}` }, (_, e) => ({ isOffered: e.agentId !== undefined }))

  on('agent.report', { subagentType: `knowledge-bases:${CHECKER}` }, async ($, e, next) => {
    if (e.parentAgentId !== undefined || e.status !== 'completed') {
      return next(e)
    }

    await refresh($)
    $.ui.toast(oneLine(e.text))

    return { consumed: 'shown to the user as a toast' }
  })

  on('turn.complete', async ($, e, next) => {
    await refresh($)

    if (Object.keys(await read($, given)).length > 0 && (await read($, givenAfter)) === null) {
      const oldest = await oldestRowId($)
      await update($, givenAfter, after => after ?? oldest)
    }

    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    const { context, now } = chatContextOf(await refresh($), await read($, included), await stillGiven($))
    $.clock.after(0, () => void checkIncluded($))

    if (context.length === 0) {
      return next(e)
    }

    const rowBefore = await newestRowId($)
    const entered = await next({ ...e, context: [...(e.context ?? []), ...context] })

    if (entered.drop === undefined) {
      await rememberGiven($, now, rowBefore)
    }

    return entered
  })

  on('session.compact', async ($, e, next) => {
    const compacted = await next(e)
    const isThisChat = e.agentId === undefined && e.trigger !== 'precompute' && compacted.messages !== undefined

    if (isThisChat) {
      await forgetGiven($)
    }

    return compacted
  })

  on('session.end', async ($, e, next) => {
    await forgetGiven($)

    return next(e)
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    const args = e.args.trim()
    const [verb = '', ...rest] = args.split(/\s+/)

    if (verb === 'add') {
      const name = rest.join(' ')
      await (name === '' ? show($, { mode: 'add' }) : attempt($, { ...LIST_VIEW, mode: 'add' }, () => add($, name)))

      return { text: 'Opened a new knowledge base.' }
    }

    const list = await refresh($)

    if (args === '') {
      await show($, LIST_VIEW)

      return { text: 'Opened your knowledge bases.' }
    }

    const found = list.find(base => [base.slug, slugOf(base.name)].includes(slugOf(args)))

    if (found === undefined) {
      await show($, LIST_VIEW)

      return { text: `No knowledge base is named "${args}".` }
    }

    await show($, { mode: 'read', slug: found.slug })

    return { text: `Opened ${found.name}.` }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) {
      return next(e)
    }

    const { Box, Button, Text } = $.ui.resolve(e)
    const list = await read($, bases)
    const slugs = await read($, included)

    return (
      <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
        <Text bold color="claude">
          Knowledge Bases
        </Text>
        {list.map(base => {
          const isIncluded = slugs.includes(base.slug)
          const { mark, ...colors } = isIncluded ? INCLUDED_CHIP : EXCLUDED_CHIP

          return (
            <Button key={`toggle:${base.slug}`} label={toggleLabelOf(base, isIncluded)} plain onPress={() => toggle($, base.slug)}>
              <Text bold={isIncluded} {...colors}>
                {` ${mark} ${base.name} `}
              </Text>
            </Button>
          )
        })}
        <Button key="manage" label="Manage" plain onPress={() => show($, LIST_VIEW)}>
          <Text color="suggestion">Manage</Text>
        </Button>
        <Button key="add" label="Add a knowledge base" plain onPress={() => show($, { mode: 'add' })}>
          <Text color="suggestion">+ Add</Text>
        </Button>
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Button, Input, Markdown, Text } = $.ui.resolve(e)
    const list = await read($, bases)
    const slugs = await read($, included)
    const current = await read($, view)
    const base = list.find(one => one.slug === current.slug)
    const problem = current.problem === null ? null : <Text color="error">{current.problem}</Text>

    if (current.mode === 'add') {
      return (
        <Box flexDirection="column" rowGap={1}>
          <Text bold>New knowledge base</Text>
          {problem}
          <Input
            key="name"
            label="Name: "
            placeholder="New Platform"
            submitLabel="create"
            autoFocus
            onSubmit={name => void attempt($, current, () => add($, name))}
          />
          <Button key="cancel" label="Cancel" onPress={() => show($, LIST_VIEW)} />
        </Box>
      )
    }

    if (base === undefined) {
      return (
        <Box flexDirection="column" rowGap={1}>
          {problem}
          {list.length === 0 && <Text dimColor>No knowledge bases yet.</Text>}
          {list.map(one => (
            <Box flexDirection="column">
              <Box flexDirection="row" columnGap={1}>
                <Button key={`list:${one.slug}`} label={one.name} onPress={() => show($, { mode: 'read', slug: one.slug })} />
                <Text color={slugs.includes(one.slug) ? 'success' : 'error'}>{slugs.includes(one.slug) ? 'In this chat' : 'Not in this chat'}</Text>
              </Box>
              <Text dimColor>{one.description}</Text>
            </Box>
          ))}
          <Button key="add" label="+ Add" variant="primary" onPress={() => show($, { mode: 'add' })} />
        </Box>
      )
    }

    if (current.mode === 'remove') {
      return (
        <Box flexDirection="column" rowGap={1}>
          <Text bold>Remove {base.name}?</Text>
          <Text>Claude stops seeing it. The file moves to {REMOVED_FOLDER}, so you can put it back.</Text>
          {problem}
          <Box flexDirection="row" columnGap={1}>
            <Button key="confirm-remove" label="Remove" onPress={() => attempt($, current, () => remove($, base))} />
            <Button key="keep" label="Keep it" variant="primary" onPress={() => show($, { mode: 'read', slug: base.slug })} />
          </Box>
        </Box>
      )
    }

    if (current.mode === 'edit') {
      const editing = draft ?? { text: base.text, version: base.version }

      return (
        <Box flexDirection="column" rowGap={1}>
          <Text bold>Edit {base.name}</Text>
          {problem}
          <Input
            key={`text:${base.slug}`}
            value={editing.text}
            rows={Math.max(MIN_EDITOR_ROWS, e.props.scroll.bodyRows - EDITOR_CHROME_ROWS)}
            submitLabel="save"
            autoFocus
            onInput={text => {
              draft = { ...editing, text }
            }}
            onSubmit={text => void attempt($, current, () => save($, base, { ...editing, text }))}
          />
          <Box flexDirection="row" columnGap={1}>
            <Button key="save" label="Save" variant="primary" onPress={() => attempt($, current, () => save($, base, draft ?? editing))} />
            <Button
              key="cancel"
              label="Cancel"
              onPress={() => {
                draft = null

                return show($, { mode: 'read', slug: base.slug })
              }}
            />
          </Box>
        </Box>
      )
    }

    const body = bodyOf(base.text)
    const isIncluded = slugs.includes(base.slug)
    const drawn = body.slice(0, MAX_DRAWN_CHARACTERS)
    const { bodyColumns } = e.props
    const wideTable = (table: Table) => {
      const widths = columnWidths(table, bodyColumns - FRAME_COLUMNS)
      const rowOf = (cells: ReturnType<typeof Text>[]) => (
        <Box flexDirection="row" columnGap={COLUMN_GAP}>
          {cells.map((cell, column) => (
            <Box width={widths[column] ?? 1} flexShrink={0}>
              {cell}
            </Box>
          ))}
        </Box>
      )

      return (
        <Box flexDirection="column" rowGap={1} borderStyle="round" borderColor="promptBorder" paddingX={1}>
          {rowOf(table.header.map(title => <Text bold color="suggestion">{plainOf(title)}</Text>))}
          {table.rows.map(cells => rowOf(cells.map(cell => (cell === '' ? <Text> </Text> : <Markdown text={inlineOf(cell)} />))))}
        </Box>
      )
    }
    /** The terminal's Markdown sizes a table to the whole terminal, so one wider than the pane would break up. */
    const text =
      e.surface === 'terminal'
        ? blocksOf(drawn).map(block => (block.kind === 'table' && !fitsIn(block, bodyColumns) ? wideTable(block) : <Markdown text={block.markdown} />))
        : [<Markdown text={drawn} />]
    const missing = base.alwaysIncluded.filter(title => !hasSection(body, title))

    return (
      <Box flexDirection="column" rowGap={1}>
        <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
          <Button key="all" label="All" hotkey="a" onPress={() => show($, LIST_VIEW)} />
          <Button key="include" label={toggleLabelOf(base, isIncluded)} hotkey="i" onPress={() => toggle($, base.slug)}>
            <Text color={isIncluded ? 'error' : 'success'}>{isIncluded ? 'Take out of chat' : 'Include in chat'}</Text>
          </Button>
          <Button key="edit" label="Edit" hotkey="e" onPress={() => startEditing($, base.slug, base)} />
          {e.surface === 'terminal' && (
            <Button key="editor" label="Open in editor" hotkey="o" onPress={() => attempt($, current, () => openInEditor($, base))} />
          )}
          <Button key="remove" label="Remove" hotkey="r" onPress={() => show($, { mode: 'remove', slug: base.slug })} />
        </Box>
        {problem}
        {base.lastUpdated !== null && isTracked(base) && (
          <Box flexDirection="row" flexWrap="wrap" columnGap={1}>
            <Text dimColor>Last updated {base.lastUpdated.slice(0, 10)}</Text>
            <Button key="check" label="Check for updates" hotkey="u" onPress={() => attempt($, current, () => checkOnRequest($, base))} />
          </Box>
        )}
        {missing.length > 0 && <Text color="error">alwaysIncludeInContext names sections this file doesn't have: {missing.join(', ')}</Text>}
        {body === '' ? <Text dimColor>Empty. Press Edit to write it.</Text> : text}
        {body.length > MAX_DRAWN_CHARACTERS && <Text dimColor>Cut short here. The rest is in {base.path}</Text>}
      </Box>
    )
  })
}
