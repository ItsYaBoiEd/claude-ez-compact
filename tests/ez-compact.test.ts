import { expect, test } from 'claude-code/testing'

// Each hook a test registers stands for the engine beneath the plugin.
type Usage = { used: number; at?: number; enabled?: boolean; noScratchpad?: boolean }

function engine(on: any, u: Usage, files: Record<string, number> = {}) {
  on('session.usage', () => ({
    value: {
      context: {
        tokens: u.used,
        window: 1_000_000,
        breakdown: {
          categories: [],
          totalTokens: u.used,
          maxTokens: 1_000_000,
          rawMaxTokens: 1_000_000,
          autoCompactThreshold: u.enabled === false ? undefined : (u.at ?? 400_000),
          isAutoCompactEnabled: u.enabled !== false,
        },
      },
      rateLimits: [],
    },
  }))
  on('session.info', () => ({ value: u.noScratchpad ? { transcriptPath: '' } : { transcriptPath: '', scratchpadDir: '/scratch' } }))
  on('clock.now', () => ({ value: 1_000 }))
  // The engine hands paths over absolute and in the platform's form: match on the file name.
  const name = (path: string) => path.split(/[\\/]/).pop() as string
  on('fs.exists', (_: any, e: any) => ({ value: name(e.path) in files }))
  on('fs.stat', (_: any, e: any) => ({ value: { mtimeMs: files[name(e.path)] ?? 0, size: 1, isFile: true, isDirectory: false } }))
  on('classic.UserPromptSubmit', () => ({}))
  on('classic.PostToolBatch', () => ({}))
  on('classic.SessionStart', () => ({}))
}

const prompt = ($: any, extra: object = {}) =>
  $.classic.UserPromptSubmit({ prompt: 'go', cwd: '/proj', ...extra })

test('nothing far from the compaction point', async ($, on) => {
  engine(on, { used: 100_000 })
  expect((await prompt($)).additionalContext ?? []).toEqual([])
})

test('three warnings, each once, in order', async ($, on) => {
  const u = { used: 0 }
  engine(on, u)
  const seen: string[] = []
  for (const used of [290_000, 305_000, 345_000, 350_000, 370_000, 380_000]) {
    u.used = used
    seen.push(...((await prompt($)).additionalContext ?? []))
  }
  expect(seen.length).toBe(3)
  expect(seen[0]).toContain('[ez-compact 1/3]')
  expect(seen[1]).toContain('[ez-compact 2/3]')
  expect(seen[2]).toContain('[ez-compact 3/3]')
  expect(seen[2]).toContain('ez-compact-notes.md')
})

test('one big jump past every band still asks for the notes', async ($, on) => {
  engine(on, { used: 390_000 })
  const out = (await prompt($)).additionalContext ?? []
  expect(out.length).toBe(3)
  expect(out[2]).toContain('Save your notes now')
})

test('follows a changed compaction point (/autocompact 1m)', async ($, on) => {
  engine(on, { used: 400_000, at: 967_000 })
  expect((await prompt($)).additionalContext ?? []).toEqual([])
})

test('quiet when auto-compaction is off', async ($, on) => {
  engine(on, { used: 990_000, enabled: false })
  expect((await prompt($)).additionalContext ?? []).toEqual([])
})

test('a subagent is left alone', async ($, on) => {
  engine(on, { used: 390_000 })
  expect((await prompt($, { agent_id: 'a1' })).additionalContext ?? []).toEqual([])
})

test('after the compact: read the notes first, and the warnings start over', async ($, on) => {
  const u = { used: 390_000 }
  engine(on, u, { 'ez-compact-notes.md': Number.MAX_SAFE_INTEGER })
  await prompt($)
  const after = await $.classic.SessionStart({ source: 'compact', cwd: '/proj' })
  expect(after.additionalContext?.[0]).toContain('Before anything else, read your notes')
  expect(after.additionalContext?.[0]).not.toContain('out of date')
  expect((await prompt($)).additionalContext?.length).toBe(3)
})

test('after the compact with no notes saved: says so', async ($, on) => {
  engine(on, { used: 390_000 })
  const after = await $.classic.SessionStart({ source: 'compact', cwd: '/proj' })
  expect(after.additionalContext?.[0]).toContain('no notes were saved')
})

test('a plain start or resume says nothing', async ($, on) => {
  engine(on, { used: 0 }, { 'ez-compact-notes.md': 1 })
  for (const source of ['startup', 'resume', 'clear'] as const) {
    expect((await $.classic.SessionStart({ source, cwd: '/proj' })).additionalContext ?? []).toEqual([])
  }
})

test('notes older than this cycle are flagged as maybe out of date', async ($, on) => {
  engine(on, { used: 390_000 }, { 'ez-compact-notes.md': 1 })
  await prompt($)
  const after = await $.classic.SessionStart({ source: 'compact', cwd: '/proj' })
  expect(after.additionalContext?.[0]).toContain('may be out of date')
})

test('without a scratchpad the notes go where Claude may write (never .claude/)', async ($, on) => {
  engine(on, { used: 390_000, noScratchpad: true })
  const out = (await prompt($, { session_id: 'abcd1234-5678' })).additionalContext ?? []
  expect(out[2]).not.toMatch(/[\/]\.claude[\/]/)
  expect(out[2]).toContain('.ez-compact')
})

test('a folder change keeps the same notes file (full session id)', async ($, on) => {
  engine(on, { used: 300_000, noScratchpad: true })
  const first = (await prompt($, { session_id: 'abcd1234-5678', cwd: '/proj' })).additionalContext?.[0] ?? ''
  const after = await $.classic.SessionStart({ source: 'compact', cwd: '/proj/sub', session_id: 'abcd1234-5678' })
  expect(first).toContain('[ez-compact 1/3]')
  expect(after.additionalContext?.[0]).toMatch(/proj[\/]\.ez-compact[\/]notes-abcd1234-5678\.md/)
})

test("a subagent's compaction leaves the main cycle alone", async ($, on) => {
  engine(on, { used: 390_000 })
  expect((await prompt($)).additionalContext?.length).toBe(3)
  const sub = await $.classic.SessionStart({ source: 'compact', cwd: '/proj', agent_id: 'a1' })
  expect(sub.additionalContext ?? []).toEqual([])
  expect((await prompt($)).additionalContext ?? []).toEqual([])
})

test('after the compact Claude checks the notes against the summary', async ($, on) => {
  engine(on, { used: 390_000 }, { 'ez-compact-notes.md': Number.MAX_SAFE_INTEGER })
  await prompt($)
  const after = await $.classic.SessionStart({ source: 'compact', cwd: '/proj' })
  expect(after.additionalContext?.[0]).toContain('Check them against the summary')
})
