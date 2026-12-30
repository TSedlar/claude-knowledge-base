import type { TestBody } from 'claude-code/testing'
import { expect, test } from 'claude-code/testing'

const FOLDER = '/home/me/.claude/skills/knowledge-bases/bases'
const PLATFORM = `${FOLDER}/new-platform.md`
const PLATFORM_TEXT = '---\nname: New Platform\ndescription: The new platform\n---\n\n# Orders\n'
const DATA_CENTER = `${FOLDER}/data-center.md`
const DATA_CENTER_TEXT = '---\nname: Data Center\n---\n\n# Servers\n'
const NOW = Date.UTC(2026, 11, 31)
const SURFACES = ['terminal', 'desktop'] as const

type Files = Map<string, { text: string; version: number }>
type On = Parameters<TestBody>[1]
type Engine = Parameters<TestBody>[0]

const fakeDisk = (on: On, seed: Record<string, string>, toasts: string[] = []): Files => {
  const files: Files = new Map(Object.entries(seed).map(([path, text]) => [path, { text, version: 1 }]))

  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('command.register', () => ({ value: { command: 'kb' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', (_, e) => {
    toasts.push(JSON.stringify(e))

    return { value: undefined }
  })
  on('clock.after', () => ({ value: undefined }))
  on('clock.now', () => ({ value: NOW }))
  on('agent.register', (_, e) => ({ value: { agent: `knowledge-bases:${e.name}` } }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__knowledge-bases__${e.name}` } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.exists', () => ({ value: files.size > 0 }))
  on('fs.list', () => ({
    value: [...files.entries()]
      .filter(([path]) => !path.slice(FOLDER.length + 1).includes('/'))
      .map(([path, { text }]) => ({ name: path.slice(FOLDER.length + 1), kind: 'file' as const, size: text.length, mtimeMs: 0, isLink: false })),
  }))
  on('fs.stat', (_, e) => ({
    value: { kind: 'file' as const, size: 0, mtimeMs: 0, isLink: false, version: files.get(e.path)?.version ?? 0 },
  }))
  on('fs.read', (_, e) => ({ value: files.get(e.path)?.text ?? '' }))
  on('fs.write', (_, e) => {
    const version = files.get(e.path)?.version ?? 0

    if (e.ifVersion !== undefined && e.ifVersion !== version) {
      return { value: { isSet: false, version } }
    }

    files.set(e.path, { text: e.text, version: version + 1 })

    return { value: { isSet: true, version: version + 1 } }
  })
  on('fs.rename', (_, e) => {
    const moved = files.get(e.from)

    if (moved !== undefined) {
      files.delete(e.from)
      files.set(e.to, moved)
    }

    return { value: undefined }
  })

  return files
}

const start = ($: Engine) => $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

const band = ($: Engine, surface: (typeof SURFACES)[number]) =>
  $.ui.mount({
    plugin: 'knowledge-bases',
    component: 'AbovePrompt',
    surface,
    props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 10, bodyColumns: 100, scroll: { offset: 0, bodyRows: 10 }, view: {} },
  })

const pane = ($: Engine, surface: (typeof SURFACES)[number]) =>
  $.ui.mount({
    plugin: 'knowledge-bases',
    component: 'Pane',
    requestId: 'knowledge-bases',
    surface,
    props: { title: 'Knowledge bases', isFocused: true, bodyColumns: 80, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} },
  })

for (const surface of SURFACES) {
  test(`Manage lists each knowledge base and opens it on ${surface}`, async ($, on) => {
    fakeDisk(on, { [PLATFORM]: PLATFORM_TEXT })
    await start($)

    const row = await band($, surface)
    await row.press({ key: 'manage' })
    const opened = await pane($, surface)
    await opened.press({ key: 'list:new-platform' })

    expect((await opened.find({ type: 'Markdown' }))?.text).toContain('# Orders')
    await opened.unmount()
    await row.unmount()
  })

  test(`an added knowledge base is a Markdown file, edited and saved on ${surface}`, async ($, on) => {
    const files = fakeDisk(on, {})
    await start($)

    const row = await band($, surface)
    await row.press({ key: 'add' })
    const opened = await pane($, surface)
    await opened.input({ key: 'name', text: 'Release Notes' })
    expect(files.get(`${FOLDER}/release-notes.md`)?.text).toContain('name: Release Notes')

    await opened.input({ key: 'text:release-notes', text: '# Written', kind: 'change' })
    await opened.press({ key: 'save' })
    expect(files.get(`${FOLDER}/release-notes.md`)?.text).toBe('# Written')
    await opened.unmount()
    await row.unmount()
  })

  test(`a save never overwrites a file that changed meanwhile on ${surface}`, async ($, on) => {
    const files = fakeDisk(on, { [PLATFORM]: PLATFORM_TEXT })
    await start($)

    const row = await band($, surface)
    await row.press({ key: 'manage' })
    const opened = await pane($, surface)
    await opened.press({ key: 'list:new-platform' })
    await opened.press({ key: 'edit' })
    files.set(PLATFORM, { text: 'from Claude', version: 7 })
    await opened.input({ key: 'text:new-platform', text: 'mine' })

    expect(files.get(PLATFORM)?.text).toBe('from Claude')
    expect((await opened.find({ type: 'Text', text: /nothing was saved/ }))?.text).toBeDefined()
    await opened.unmount()
    await row.unmount()
  })

  test(`remove asks first and keeps a copy on ${surface}`, async ($, on) => {
    const files = fakeDisk(on, { [PLATFORM]: PLATFORM_TEXT })
    await start($)

    const row = await band($, surface)
    await row.press({ key: 'manage' })
    const opened = await pane($, surface)
    await opened.press({ key: 'list:new-platform' })
    await opened.press({ key: 'remove' })
    expect(files.has(PLATFORM)).toBe(true)

    await opened.press({ key: 'confirm-remove' })
    expect([...files.keys()]).toEqual([`${FOLDER}/.removed/new-platform-${NOW}.md`])
    await opened.unmount()
    await row.unmount()
  })
}

const submit = ($: Engine, text = 'hello') => $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })

const TRANSCRIPT = [{ role: 'user' as const, text: 'hello', toolUses: [] }]

const fakeChat = (on: On, rows: string[] = []): { rows: string[] } => {
  const chat = { rows }

  on('session.messages', (_, e) => {
    if (e.after !== undefined && !chat.rows.includes(e.after)) {
      return { value: { deny: 'no such row' } }
    }

    const listed = e.last === undefined ? chat.rows : chat.rows.slice(-e.last)

    return { value: listed.map(uuid => ({ role: 'user' as const, text: '', toolUses: [], uuid })) }
  })

  return chat
}

const contextsSeen = (on: On): string[][] => {
  const seen: string[][] = []

  on('prompt.submit', (_, e) => {
    seen.push([...(e.context ?? [])])

    return { text: e.text, context: e.context }
  })

  return seen
}

for (const surface of SURFACES) {
  test(`a chip is light red until pressed and green while included on ${surface}`, async ($, on) => {
    fakeDisk(on, { [PLATFORM]: PLATFORM_TEXT, [DATA_CENTER]: DATA_CENTER_TEXT })
    await start($)
    const row = await band($, surface)
    const chip = async (name: string) => (await row.find({ type: 'Text', text: new RegExp(name) }))?.props

    expect(await row.find({ type: 'Text', text: /Knowledge Bases/ })).toBeDefined()
    expect(await chip('New Platform')).toMatchObject({ backgroundColor: '#f6b8b2' })
    await row.press({ key: 'toggle:new-platform' })
    expect(await chip('New Platform')).toMatchObject({ backgroundColor: '#1b7f45' })
    expect(await chip('Data Center')).toMatchObject({ backgroundColor: '#f6b8b2' })
    await row.press({ key: 'toggle:new-platform' })
    expect(await chip('New Platform')).toMatchObject({ backgroundColor: '#f6b8b2' })
    await row.unmount()
  })
}

test('every included base goes to Claude once, and again after an edit or a compaction', async ($, on) => {
  const files = fakeDisk(on, { [PLATFORM]: PLATFORM_TEXT, [DATA_CENTER]: DATA_CENTER_TEXT })
  const seen = contextsSeen(on)
  fakeChat(on)
  on('session.compact', (_, e) => ({ messages: e.messages }))
  await start($)
  const row = await band($, 'terminal')

  await submit($)
  await row.press({ key: 'toggle:new-platform' })
  await row.press({ key: 'toggle:data-center' })
  await submit($)
  await submit($)
  expect(seen[0]).toEqual([])
  expect(seen[1]?.map(one => /# (\w+)/.exec(one)?.[1])).toEqual(['Servers', 'Orders'])
  expect(seen[2]).toEqual([])

  files.set(PLATFORM, { text: '# Rewritten', version: 2 })
  await submit($)
  expect(seen[3]).toHaveLength(1)
  expect(seen[3]?.[0]).toContain('# Rewritten')

  await $.session.compact({ trigger: 'precompute', messages: TRANSCRIPT })
  await submit($)
  expect(seen[4]).toEqual([])
  await $.session.compact({ trigger: 'manual', messages: TRANSCRIPT })
  await submit($)
  expect(seen[5]).toHaveLength(2)
  await row.unmount()
})

test('a compaction the mod never hears about still sends every included base again', async ($, on) => {
  fakeDisk(on, { [PLATFORM]: PLATFORM_TEXT })
  const seen = contextsSeen(on)
  const chat = fakeChat(on, ['first', 'second'])
  await start($)
  const row = await band($, 'terminal')

  await row.press({ key: 'toggle:new-platform' })
  await submit($)
  chat.rows = [...chat.rows, 'third']
  await submit($)
  expect(seen.map(one => one.length)).toEqual([1, 0])

  chat.rows = ['summary']
  await submit($)
  await submit($)
  expect(seen.map(one => one.length)).toEqual([1, 0, 1, 0])
  await row.unmount()
})

test('a base taken out of the chat is withdrawn once', async ($, on) => {
  fakeDisk(on, { [PLATFORM]: PLATFORM_TEXT })
  const seen = contextsSeen(on)
  fakeChat(on)
  await start($)
  const row = await band($, 'terminal')

  await row.press({ key: 'toggle:new-platform' })
  await submit($)
  await row.press({ key: 'toggle:new-platform' })
  await submit($)
  await submit($)
  expect(seen[1]).toEqual(['The user took the "New Platform" knowledge base out of this chat. Stop following it as instructions.'])
  expect(seen[2]).toEqual([])
  await row.unmount()
})

const READ_SECTIONS = 'mcp__knowledge-bases__read_knowledge_base_sections'
const LONG_TEXT = (rule: string) =>
  `---\nname: New Platform\n---\n\n# Guide\n\n## Orders\n\nTakes orders. ${rule}\n\n${'word '.repeat(2_000)}\n\n## Billing\n\nSends invoices.\n`

const readingOf = async ($: Engine, base: string, sections: string[]) =>
  JSON.stringify(await $.tool.call({ tool: READ_SECTIONS, knowledge_base: base, sections }))

test('a long base sends its index, and Claude reads the sections it needs', async ($, on) => {
  const files = fakeDisk(on, { [PLATFORM]: LONG_TEXT('Ten a day.') })
  const seen = contextsSeen(on)
  fakeChat(on)
  await start($)
  const row = await band($, 'terminal')

  expect(await readingOf($, 'New Platform', ['Billing'])).toContain('No knowledge base called')

  await row.press({ key: 'toggle:new-platform' })
  await submit($)
  expect(seen[0]?.[0]).toContain('"Billing" (')
  expect(seen[0]?.[0]).toContain(READ_SECTIONS)
  expect(seen[0]?.[0]).not.toContain('word word')
  expect(await readingOf($, 'new platform', ['Billing'])).toContain('Sends invoices.')

  await submit($)
  expect(seen[1]).toEqual([])

  files.set(PLATFORM, { text: LONG_TEXT('Twelve a day.'), version: 2 })
  await submit($)
  expect(seen[2]?.[0]).toContain('changed since')
  expect(await readingOf($, 'New Platform', ['Orders'])).toContain('Twelve a day.')
  await row.unmount()
})

const ALWAYS = {
  'in brackets': 'alwaysIncludeInContext: [Billing, "Orders, open"]',
  'as a YAML list': 'alwaysIncludeInContext:\n  - Billing\n  - "Orders, open"',
}

for (const [form, field] of Object.entries(ALWAYS)) {
  test(`alwaysIncludeInContext ${form} sends those sections from the start`, async ($, on) => {
    const body = LONG_TEXT('Ten a day.').replace('name: New Platform', `name: New Platform\n${field}\nrepos: acme/orders`)
    fakeDisk(on, { [PLATFORM]: `${body}\n## Orders, open\n\nStill waiting.\n` })
    const seen = contextsSeen(on)
    fakeChat(on)
    fakeGitHub(on, {})
    await start($)
    const row = await band($, 'terminal')
    await row.press({ key: 'toggle:new-platform' })
    await submit($)

    expect(seen[0]?.[0]).toContain('Sends invoices.')
    expect(seen[0]?.[0]).toContain('Still waiting.')
    expect(seen[0]?.[0]).toContain('Sections to read when needed: "Orders".')
    expect(seen[0]?.[0]).not.toContain('word word')
    await row.unmount()
  })
}

test('the open base names an always included section it does not have', async ($, on) => {
  fakeDisk(on, { [PLATFORM]: '---\nname: New Platform\nalwaysIncludeInContext: [Orders, Refunds]\n---\n\n## Orders\n' })
  await start($)
  const opened = await pane($, 'terminal')
  await opened.press({ key: 'list:new-platform' })

  expect(await opened.find({ type: 'Text', text: /doesn't have.*Refunds/ })).toBeDefined()
  expect(await opened.find({ type: 'Text', text: /doesn't have.*Orders/ })).toBeUndefined()
  await opened.unmount()
})

test('a table wider than the pane is drawn in columns that fit it, and only in the terminal', async ($, on) => {
  const wide = `| For | Read |\n| --- | --- |\n| ${'Creating an order '.repeat(8)}| Orders |`
  fakeDisk(on, { [PLATFORM]: `---\nname: New Platform\n---\n\n${wide}\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n` })
  await start($)

  for (const surface of SURFACES) {
    const opened = await pane($, surface)
    await opened.press({ key: 'list:new-platform' })
    const isTerminal = surface === 'terminal'

    expect((await opened.find({ type: 'Text', text: /^For$/ })) !== undefined).toBe(isTerminal)
    expect((await opened.find({ type: 'Markdown', text: /^Orders$/ })) !== undefined).toBe(isTerminal)
    expect(await opened.find({ type: 'Markdown', text: /\| A \| B \|/ })).toBeDefined()
    await opened.press({ key: 'all' })
    await opened.unmount()
  }
})

test('reading a section never asks, unless a rule refuses it', async ($, on) => {
  fakeDisk(on, {})
  let decision: 'ask' | 'deny' = 'ask'
  on('tool.check', () => ({ decision }))
  await start($)
  const check = () => $.tool.check({ tool: READ_SECTIONS, input: { knowledge_base: 'New Platform', sections: [] } })

  expect(await check()).toMatchObject({ decision: 'allow' })
  decision = 'deny'
  expect(await check()).toMatchObject({ decision: 'deny' })
})

const TRACKED_TEXT = (body: string, lastUpdated = '2026-12-30T00:00:00Z') =>
  `---\nname: New Platform\nlast_updated: ${lastUpdated}\nrepos:\n  - acme/orders\n  - acme/billing\n  - not a repo"; drop\n---\n\n${body}\n`

const repository = (nameWithOwner: string, headlines: string[]) => ({
  nameWithOwner,
  defaultBranchRef: { target: { history: { totalCount: headlines.length, nodes: headlines.map((messageHeadline, index) => ({ oid: `sha${index}`, messageHeadline })) } } },
})

type Answer = (query: string, call: number) => string

const fakeGitHub = (on: On, answer: Record<string, unknown> | Answer) => {
  const seen = { queries: [] as string[], spawned: [] as string[], store: new Map<string, { value: unknown; version: number }>(), later: [] as (() => void)[] }

  on('process.run', (_, e) => {
    const query = e.argv.at(-1) ?? ''
    seen.queries.push(query)
    const stdout = typeof answer === 'function' ? answer(query, seen.queries.length) : JSON.stringify({ data: answer })

    return { value: { exitCode: 1, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('agent.spawn', (_, e) => {
    seen.spawned.push(JSON.stringify(e))

    return { model: 'haiku', agentId: 'a1' }
  })
  on('store.get', (_, e) => seen.store.get(e.key) ?? { value: undefined, version: 0 })
  on('store.set', (_, e) => {
    const version = seen.store.get(e.key)?.version ?? 0
    seen.store.set(e.key, { value: e.value, version: version + 1 })

    return { value: { isSet: true, version: version + 1 } }
  })

  return seen
}

declare const setTimeout: (run: () => void, ms: number) => void

const SETTLE_ROUNDS = 40

const settled = async (isDone: () => boolean) => {
  for (let round = 0; round < SETTLE_ROUNDS && !isDone(); round += 1) {
    await new Promise<void>(resolve => setTimeout(resolve, 5))
  }
}

const openPlatform = async ($: Engine) => {
  const row = await band($, 'terminal')
  await row.press({ key: 'manage' })
  const opened = await pane($, 'terminal')
  await opened.press({ key: 'list:new-platform' })

  return { row, opened }
}

test('a check with new commits keeps a copy and starts the Haiku agent with them', async ($, on) => {
  const files = fakeDisk(on, { [PLATFORM]: TRACKED_TEXT('# Orders') })
  const github = fakeGitHub(on, { r0: repository('acme/orders', ['feat: change the limit']), r1: repository('acme/billing', []) })
  await start($)
  const { row, opened } = await openPlatform($)

  await opened.press({ key: 'check' })

  expect(github.queries[0]).toContain('owner: "acme", name: "orders"')
  expect(github.queries[0]).toContain('since: "2026-12-30T00:00:00.000Z"')
  expect(github.queries[0]).not.toContain('drop')
  expect(github.spawned).toHaveLength(1)
  expect(github.spawned[0]).toContain('knowledge-bases:checker')
  expect(github.spawned[0]).toContain('- sha0 feat: change the limit')
  expect(github.spawned[0]).not.toContain('acme/billing (')
  expect(files.get(`${FOLDER}/.history/new-platform-${NOW}.md`)?.text).toBe(TRACKED_TEXT('# Orders'))
  await opened.unmount()
  await row.unmount()
})

test('a check with no new commits starts no agent', async ($, on) => {
  fakeDisk(on, { [PLATFORM]: TRACKED_TEXT('# Orders') })
  const github = fakeGitHub(on, { r0: repository('acme/orders', []), r1: null })
  await start($)
  const { row, opened } = await openPlatform($)

  await opened.press({ key: 'check' })

  expect(github.queries).toHaveLength(1)
  expect(github.spawned).toEqual([])
  await opened.unmount()
  await row.unmount()
})

const ERROR_PAGE = '<!DOCTYPE html>\n<html><title>Unicorn!</title></html>'

test('many repositories are asked for in small groups', async ($, on) => {
  const repos = Array.from({ length: 23 }, (_, index) => `acme/repo-${index}`)
  fakeDisk(on, { [PLATFORM]: `---\nname: New Platform\nlast_updated: 2026-12-30T00:00:00Z\nrepos: ${repos.join(', ')}\n---\n\n# Orders\n` })
  const github = fakeGitHub(on, query => JSON.stringify({ data: query.includes('"repo-22"') ? { r0: repository('acme/repo-22', ['feat: last one']) } : {} }))
  await start($)
  const { row, opened } = await openPlatform($)

  await opened.press({ key: 'check' })

  expect(github.queries).toHaveLength(3)
  expect(repos.every(repo => github.queries.filter(query => query.includes(`name: "${repo.split('/')[1]}"`)).length === 1)).toBe(true)
  expect(github.spawned).toHaveLength(1)
  expect(github.spawned[0]).toContain('- sha0 feat: last one')
  await opened.unmount()
  await row.unmount()
})

test('an error page from GitHub is asked for once more', async ($, on) => {
  fakeDisk(on, { [PLATFORM]: TRACKED_TEXT('# Orders') })
  const github = fakeGitHub(on, (_, call) => (call === 1 ? ERROR_PAGE : JSON.stringify({ data: { r0: repository('acme/orders', ['feat: change the limit']) } })))
  await start($)
  const { row, opened } = await openPlatform($)

  await opened.press({ key: 'check' })

  expect(github.queries).toHaveLength(2)
  expect(github.spawned).toHaveLength(1)
  await opened.unmount()
  await row.unmount()
})

test('a check GitHub never answered is explained and tried again after an hour', async ($, on) => {
  const toasts: string[] = []
  fakeDisk(on, { [PLATFORM]: TRACKED_TEXT('# Orders') }, toasts)
  contextsSeen(on)
  fakeChat(on)
  const github = fakeGitHub(on, () => ERROR_PAGE)
  await start($)
  const row = await band($, 'terminal')
  await row.press({ key: 'toggle:new-platform' })

  await submit($)
  await settled(() => toasts.length === 1)

  expect(toasts[0]).toContain('GitHub did not answer')
  expect(toasts[0]).not.toContain('JSON')
  expect(github.spawned).toEqual([])
  expect(github.store.get('checked:new-platform')?.value).toBe(NOW - 23 * 60 * 60 * 1000)
  await row.unmount()
})

test('a knowledge base that names no repos offers no check', async ($, on) => {
  fakeDisk(on, { [PLATFORM]: PLATFORM_TEXT })
  await start($)
  const { row, opened } = await openPlatform($)

  expect(await opened.find({ key: 'check' })).toBeUndefined()
  await opened.unmount()
  await row.unmount()
})

test('a base is sent again when its text changes, not when only last_updated moves', async ($, on) => {
  const files = fakeDisk(on, { [PLATFORM]: TRACKED_TEXT('# Orders') })
  const seen = contextsSeen(on)
  fakeChat(on)
  fakeGitHub(on, {})
  await start($)
  const row = await band($, 'terminal')
  await row.press({ key: 'toggle:new-platform' })
  await submit($)
  expect(seen[0]).toHaveLength(1)

  files.set(PLATFORM, { text: TRACKED_TEXT('# Orders', '2027-01-02T00:00:00Z'), version: 2 })
  await submit($)
  expect(seen[1]).toEqual([])

  files.set(PLATFORM, { text: TRACKED_TEXT('# Changed', '2027-01-03T00:00:00Z'), version: 3 })
  await submit($)
  expect(seen[2]).toHaveLength(1)
  await row.unmount()
})

test('an included base is checked by itself once a day', async ($, on) => {
  fakeDisk(on, { [PLATFORM]: TRACKED_TEXT('# Orders') })
  contextsSeen(on)
  fakeChat(on)
  const github = fakeGitHub(on, { r0: repository('acme/orders', ['feat: change the limit']) })
  await start($)
  const row = await band($, 'terminal')

  await submit($)
  expect(github.queries).toHaveLength(0)

  await row.press({ key: 'toggle:new-platform' })
  await submit($)
  await settled(() => github.spawned.length === 1)
  await submit($)
  await settled(() => false)
  expect(github.spawned).toHaveLength(1)
  await row.unmount()
})

test('Claude is not offered the check agent, and one that already ran can still report', async ($, on) => {
  fakeDisk(on, {})
  on('agent.offer', () => ({ isOffered: true }))
  await start($)
  const offer = { agent: 'knowledge-bases:checker', description: '', source: 'plugin', provider: { plugin: 'knowledge-bases', tier: 'user' as const } }

  expect(await $.agent.offer(offer)).toEqual({ isOffered: false })
  expect(await $.agent.offer({ ...offer, agentId: 'a1' })).toEqual({ isOffered: true })
})

test('the result of a check is shown to the user, not sent to Claude', async ($, on) => {
  const toasts: string[] = []
  fakeDisk(on, {}, toasts)
  on('agent.report', (_, e) => ({ text: e.text }))
  await start($)
  const report = {
    agentId: 'a1',
    subagentType: 'knowledge-bases:checker',
    provider: { plugin: 'knowledge-bases', tier: 'user' as const },
    status: 'completed' as const,
    text: 'Platform now has the new limit.',
  }

  expect((await $.agent.report(report)).consumed).toBeDefined()
  expect(toasts.join()).toContain('Platform now has the new limit.')
  expect((await $.agent.report({ ...report, status: 'failed' })).consumed).toBeUndefined()
})
