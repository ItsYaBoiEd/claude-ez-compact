import type { EngineInterface as Engine, Register } from 'claude-code'
import type { Cycle } from '../types'

// ez-compact: three warnings before Claude Code auto-compacts, one notes file, and "read your notes first"
// right after the summary.

const CYCLE = { plugin: 'ez-compact', key: 'cycle' } as const
const FRESH: Cycle = { delivered: [], firstWarnAt: null }

/** Share of the compaction point still free when each warning goes out. */
const BANDS = [0.25, 0.15, 0.08]
const NOTES_FILE = 'ez-compact-notes.md'

const k = (n: number) => `${Math.max(0, Math.round(n / 1000))}k tokens`

const WARNINGS = [
  (left: number, _notes: string) =>
    `[ez-compact 1/3] About ${k(left)} left before Claude Code auto-compacts this conversation and replaces it ` +
    `with a short summary. Anything the summary leaves out is gone. Plan what you can finish before then, and keep working.`,
  (left: number, notes: string) =>
    `[ez-compact 2/3] About ${k(left)} left before auto-compaction. Wrap up the job in hand: finish the step ` +
    `you are on rather than starting a big new one. Your notes file is ${notes}.`,
  (left: number, notes: string) =>
    `[ez-compact 3/3] About ${k(left)} left before auto-compaction. Save your notes now: overwrite ${notes} with ` +
    `two sections, "## Done" (what is finished, with files and commands) and "## Next" (the exact next steps, ` +
    `open questions and decisions made, with why). Then keep working, and keep both sections current until the summary comes.`,
]

/**
 * Where the notes live: the session's scratchpad, or, when the session has none (a `claude -p` run), a
 * `.ez-compact` folder in the project, one file per session. Never `.claude/`: Claude Code refuses writes there.
 */
async function notesPath($: Engine, cwd: string, sessionId: string): Promise<string> {
  const cycle = await readCycle($)
  if (cycle.notes) return cycle.notes
  const { scratchpadDir } = await $.session.info()
  const notes = scratchpadDir ? `${scratchpadDir}/${NOTES_FILE}` : `${cwd}/.ez-compact/notes-${sessionId || 'session'}.md`
  await $.state.set(CYCLE, { ...cycle, notes })
  return notes
}

async function readCycle($: Engine): Promise<Cycle> {
  return (await $.state.get(CYCLE)).value ?? FRESH
}

/** The warnings newly due at this moment, or none. Two bands crossed at once give both. */
async function warnings($: Engine, cwd: string, sessionId: string): Promise<string[]> {
  const usage = await $.session.usage({ breakdown: 'summary' })
  const b = usage.context.breakdown
  const at = b?.autoCompactThreshold
  if (!b || !b.isAutoCompactEnabled || !at) return []
  const used = Math.max(b.totalTokens, usage.context.tokens ?? 0)
  const left = at - used
  const cycle = await readCycle($)
  const due = BANDS.map((band, i) => (left <= band * at ? i : -1)).filter(i => i >= 0 && !cycle.delivered.includes(i))
  if (due.length === 0) return []
  const notes = await notesPath($, cwd, sessionId)
  const texts = due.map(i => WARNINGS[i]!(left, notes))
  await $.state.set(CYCLE, {
    ...(await readCycle($)),
    delivered: [...cycle.delivered, ...due],
    firstWarnAt: cycle.firstWarnAt ?? (await $.clock.now()),
  })
  return texts
}

async function addWarnings(
  $: Engine,
  e: { agent_id?: string; cwd: string; session_id: string },
  result: { additionalContext?: string[] },
) {
  if (e.agent_id) return result // a subagent compacts on its own; this watches the main conversation
  const due = await warnings($, e.cwd, e.session_id)
  return due.length ? { ...result, additionalContext: [...(result.additionalContext ?? []), ...due] } : result
}

/** What Claude is told right after a compaction. */
async function afterCompact($: Engine, cwd: string, sessionId: string): Promise<string> {
  const notes = await notesPath($, cwd, sessionId)
  const cycle = await readCycle($)
  await $.state.set(CYCLE, { ...FRESH, notes })
  if (!(await $.fs.exists(notes))) {
    return (
      `[ez-compact] The conversation was just compacted into a summary, and no notes were saved first ` +
      `(${notes} does not exist). Carry on from the summary.`
    )
  }
  const { mtimeMs } = await $.fs.stat(notes)
  const isFresh = cycle.firstWarnAt !== null && mtimeMs >= cycle.firstWarnAt
  return (
    `[ez-compact] The conversation was just compacted into a summary. Before anything else, read your notes in ` +
    `${notes}. Check them against the summary: anything the summary shows was done after the notes were written ` +
    `counts as done. Then carry on from the first step in "## Next" that is still open.` +
    (isFresh ? '' : ' They were not updated before this compaction, so they may be out of date: trust the summary where they differ.')
  )
}

export const register: Register = on => {
  on('classic.UserPromptSubmit', async ($, e, next) => addWarnings($, e, await next(e)))
  on('classic.PostToolBatch', async ($, e, next) => addWarnings($, e, await next(e)))
  on('classic.SessionStart', async ($, e, next) => {
    const result = await next(e)
    if (e.source !== 'compact' || (e as { agent_id?: string }).agent_id) return result
    const text = await afterCompact($, e.cwd, e.session_id)
    return { ...result, additionalContext: [...(result.additionalContext ?? []), text] }
  })
}
