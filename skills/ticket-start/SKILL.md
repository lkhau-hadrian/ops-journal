---
name: ticket-start
description: Start (or resume) an Ops Journal ticket in this terminal — opens a timed segment linked to this Claude session, loads the ticket's context, where-we-are, and recent journal so work continues with full awareness. Use when the user says "start ticket 049", "resume ticket", "/ticket-start 049", or "let's work on 049".
---

# Start ticket

1. Run from the repo directory the work happens in (the segment records cwd, branch, and starting SHA):

```bash
ops start <id>
```

   If it errors with "already running", say so and continue working; the clock is on. If "closed", ask whether to `ops reopen <id>` first.
2. Read the JSON it prints: `context.situation`, `context.notes`, `context.resources`, `where_we_are`, `waiting_on`, and `recent_journal`. This is the ticket's memory. Absorb it.
3. Reply with a short brief, no more than five lines: what the ticket is, where it was left, what is waiting on the user, and what you propose to do first. Then do the work.

While the ticket runs, a heartbeat harvests this session's transcript and git activity on a cadence and writes journal entries. You do not need to journal as you go. Do not start another ticket in this session without stopping this one; `ops start` auto-stops it, but say so if it happens.
