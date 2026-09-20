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

3. Run `ops project show <project-name>` and check `agreements`; a broken one goes in `watch_for`. From `ops show`, sum the segments: total duration, total tokens (input, output, cache write, cache read), commits, entries. Write the final entry with the outcome and the cost:

```bash
ops journal <id> --json '{"headline":"Closed: <outcome in one line>","body":"<what shipped, PR/commit ids, total segments/duration/tokens, what was deferred and where it went>","loop_step":"merge","lessons":["<one to three, each true elsewhere>"],"watch_for":"<deferred scope or open flag, or null>","waiting_on":null,"resolved":"<flags this close resolved, or null>","resolves":["<ids of open flags this closed, from `ops show`, or empty>"],"provenance":"model"}'
```

4. Reply with four lines: outcome, total duration, total tokens, and anything deferred.
