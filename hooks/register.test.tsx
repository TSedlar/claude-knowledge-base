import type { TestBody } from 'claude-code/testing'
import { expect, test } from 'claude-code/testing'

const FOLDER = '/home/me/.claude/skills/knowledge-bases/bases'
const PLATFORM = `${FOLDER}/new-platform.md`
const PLATFORM_TEXT = '---\nname: New Platform\ndescription: The new platform\n---\n\n# Orders\n'
const DATA_CENTER = `${FOLDER}/data-center.md`
const DATA_CENTER_TEXT = '---\nname: Data Center\n---\n\n# Servers\n'
const SURFACES = ['terminal', 'desktop'] as const

type Files = Map<string, { text: string; version: number }>
type On = Parameters<TestBody>[1]
type Engine = Parameters<TestBody>[0]

const fakeDisk = (on: On, seed: Record<string, string>): Files => {
  const files: Files = new Map(Object.entries(seed).map(([path, text]) => [path, { text, version: 1 }]))

  on('env.get', (_, e) => ({ value: e.name === 'HOME' ? '/home/me' : undefined }))
  on('command.register', () => ({ value: { command: 'kb' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => ({ value: undefined }))
  on('clock.now', () => ({ value: 42 }))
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
    expect([...files.keys()]).toEqual([`${FOLDER}/.removed/new-platform-42.md`])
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
