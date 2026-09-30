---
name: ticket-start
description: Start (or resume) an Ops Journal ticket in this terminal — opens a timed segment linked to this Claude session, loads the ticket's context, where-we-are, and recent journal so work continues with full awareness. Use when the user says "start ticket 049", "resume ticket", "/ticket-start 049", or "let's work on 049".
---

# Start ticket

**Check first — the session may already be bound.** A `SessionStart` hook runs `ops bind`,
which infers the ticket from the directory and branch, so in a named worktree the clock is
usually already on. Run `ops whoami` to see what is bound and why. If it is the ticket you
want, skip to step 2 and read its memory; do not open a second segment.

Use `ops start` when inference declined (an ambiguous checkout like `nexus` on `main`, where
several open tickets share the repo) or when it bound the wrong ticket.

1. Run from the repo directory the work happens in (the segment records cwd, branch, and starting SHA):

```bash
ops start <id>
```

   If it errors with "already running", say so and continue working; the clock is on. If "closed", ask whether to `ops reopen <id>` first.
2. Read the JSON it prints: `context.situation`, `context.notes`, `context.resources`, `star`, `where_we_are`, `waiting_on`, and `recent_journal`. This is the ticket's memory. Absorb it.
3. If `star` is `null`, write the draft story now, before any work. Plain language for someone who was not in the room: no file paths, no ids beyond a ticket or PR number, no jargon the requester would not use. `situation` says what was going on and who asked; `task` says what we set out to change, one sentence; `action` and `result` are what you expect to do and how you expect it to end, phrased as intent ("Remove the check that…", "The request should commit once…"). Close will replace them with what actually happened.

   **Scannable.** In each of the four fields, wrap the two or three phrases that carry the meaning in `**double asterisks**`: the verb and the outcome (`**could not find**`, `**passing typecheck, lint and e2e**`, `**waiting on Sean**`). Never a whole sentence. The app renders these as the bright layer a reader lands on in two seconds. Mark them yourself: a writer who knows the story marks better than a second pass. If a field arrives flat, `ops star` marks it on write and the heartbeat backfills, so nothing stays grey either way.

```bash
ops star <id> --json '{"situation":"<who noticed what, where, and what they asked for>","task":"<the one change we set out to make>","action":"<what we expect to do, in plain words>","result":"<how we expect it to end>","status":"draft"}'
```

   If `star` already exists, leave it; close owns the final version.
4. Reply with a short brief, no more than five lines: what the ticket is, where it was left, what is waiting on the user, and what you propose to do first. Then do the work.

While the ticket runs, a heartbeat harvests this session's transcript and git activity on a cadence and writes journal entries. You do not need to journal as you go. Do not start another ticket in this session without stopping this one; `ops start` auto-stops it, but say so if it happens.
