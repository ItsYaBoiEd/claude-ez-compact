# claude-ez-compact

When a Claude Code conversation gets long, Claude Code **auto-compacts** it: the whole conversation is replaced by a short summary. Anything that summary leaves out, Claude doesn't have any more. With the new 400k auto-compact default on most 1M-context models, this now happens far sooner than it used to.

**ez-compact** makes Claude ready for it:

1. **Three warnings before the summary.** It watches how much room is left before Claude Code's own compaction point, and tells Claude three times as it gets close:
   - *Plan what you can finish.*
   - *Wrap up the job in hand.*
   - *Save your notes now*: one file, with what's **Done** and what's **Next**.
2. **Right after the summary**, it tells Claude: *read your notes first*, check them against the summary, then carry on from what's still open in **Next**.

The summary still comes. Claude has just written its notes before it does.

The plugin asks; Claude does the saving. It works best on ordinary sessions that grow step by step. If one huge step (a giant file or tool result) jumps straight to the compaction point, or a session compacts while idle, there may be no chance to save; Claude is then told so after the summary.

## Install

At the prompt of a Claude Code session in your terminal:

```
/plugin install ez-compact --marketplace ItsYaBoiEd/claude-ez-compact
```

Answer `y` to add the marketplace, then pick a scope (your user, or just this project). Start a new session and it's on. `/plugin` lists it, so you can check it's enabled.

Needs a recent Claude Code with plugin hooks modules (built and tested on 2.1.337).

## A real run, before and after

A test session with a 100k compaction window had to read 16 files one at a time and report the secret code in each. It auto-compacted twice. Here is the first compaction, from the session's own log (folder paths shortened).

**Before the summary.** After the third warning, Claude saved its notes:

```
## Done
Read so far (codes): 1=8731, 2=5332, 3=3078, 4=9056, 5=2438, 6=4088

## Next
Read chapter07.txt through chapter16.txt, one Read call per step. After chapter 16,
reply with the sixteen codes in order only.
```

It then read `chapter07.txt` (code 6011). Auto-compaction ran: 67,290 tokens became an 11,392-token summary.

**After the summary.** Claude's first move was to bring its notes up to date with the summary, not to start chapter 7 again:

```
Read so far (codes): 1=8731, 2=5332, 3=3078, 4=9056, 5=2438, 6=4088, 7=6011
## Next
Read chapter08.txt through chapter16.txt ...
```

Then it read `chapter08.txt`, the right next step. Over both compactions it read every file exactly once, and its final answer had all 16 codes right.

## How it works

- It reads the session's compaction point from Claude Code itself, so it follows the 400k default, `/autocompact 1m` or any other window. One exception: the `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` variable can make Claude Code compact earlier than the point it reports, so warnings can come late or not at all with it set.
- If auto-compaction is off, there are no warnings. A manual `/compact` still gets the read-your-notes message.
- Warnings go out when 25%, 15% and 8% of the room before the compaction point is left. Each one goes out once per compaction. If one big step jumps past several at once, Claude gets all of them together, including *save your notes*.
- The notes file is `ez-compact-notes.md` in the session's scratchpad folder. A session with no scratchpad (a `claude -p` run) uses `.ez-compact/notes-<session>.md` in your project instead: add `.ez-compact/` to your `.gitignore` if you don't want it committed. The warnings give Claude the exact path.
- Claude Code also puts recently used files back after a summary, so Claude often has its notes in view straight away.
- After a compaction, if the notes weren't updated since the first warning (say, a huge tool result compacted before Claude could save), Claude is told they may be out of date. If there are no notes at all, it's told to carry on from the summary.
- It watches the main conversation only. Subagents compact on their own.

It's about a hundred lines: [`hooks/register.ts`](hooks/register.ts).

## Settings it doesn't need

None. If you want a different compaction point, use Claude Code's own `/autocompact`, and ez-compact follows it.

## Uninstall

```
/plugin uninstall ez-compact
```

## Licence

MIT. Made by [DevelopEd](https://develop-ed.com).
