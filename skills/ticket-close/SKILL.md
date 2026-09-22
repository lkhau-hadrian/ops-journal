---
name: ticket-close
description: Close an Ops Journal ticket for good — stops any running segment, writes the final journal entry (outcome, total cost, lessons), and marks the ticket closed. Different from stop, which only pauses. Use when the user says "close ticket 049", "/ticket-close 049", "ship it and close", or the work is fully done and merged.
---

# Close ticket

1. Confirm the work is actually done. If a PR is open and unmerged, say so and ask whether to close anyway; scope closed unfinished is the thing this journal exists to catch.
2. Run:

```bash
ops close <id>
ops show <id>
```

3. Run `ops project show <project-name>` and check `agreements`; a broken one goes in `watch_for`. From `ops show`, sum the segments: total duration, commits, entries. Write the final entry with the outcome:

   **Voice.** Same as stop: one reader, scanning. Headline is "Closed: " plus one plain sentence on the outcome, no semicolons, no ids. Body: what shipped and where it lives (PR numbers are fine here), what was deferred and where it went, in 2 to 4 sentences. Do not list token counts, segment counts or flag ids in prose; the segments and `resolves` hold those. `lessons`: at most one. `resolved`: null.

```bash
ops journal <id> --json '{"headline":"Closed: <one plain sentence, the outcome>","body":"<what shipped and where (PR numbers ok), what was deferred and where it went; 2-4 sentences>","loop_step":"merge","lessons":["<at most one, only if it changes how Lannon works next time>"],"watch_for":"<deferred scope or open flag, or null>","waiting_on":null,"resolved":null,"resolves":["<ids of open flags this closed, from `ops show`, or empty>"],"provenance":"model","code_notes":[{"path":"<repo-relative file this session changed>","added":<lines added per git>,"removed":<lines removed per git>,"why":"<one plain sentence: what the file now does differently and why it matters>"}]}'
```

4. Finalise the story. Rewrite all four STAR fields from what actually happened, not from the draft: `situation` as the requester would tell it, `task` as the one change, `action` as what was done in plain words (which screens or rules changed, what was caught and fixed along the way), `result` as what works now, what still does not, and where it lives (PR number, merged or not). No file paths. Someone who never opened the repo must be able to read it in under a minute and repeat it in a meeting.

   **Scannable.** In each of the four fields, wrap the two or three phrases that carry the meaning in `**double asterisks**`: the verb and the outcome (`**could not find**`, `**passing typecheck, lint and e2e**`, `**waiting on Sean**`). Never a whole sentence. The app renders these as the bright layer a reader lands on in two seconds. Mark them yourself: a writer who knows the story marks better than a second pass. If a field arrives flat, `ops star` marks it on write and the heartbeat backfills, so nothing stays grey either way.

```bash
ops star <id> --json '{"situation":"…","task":"…","action":"…","result":"…","status":"final"}'
```

5. Reply with four lines: outcome, total duration, total tokens, and anything deferred.
