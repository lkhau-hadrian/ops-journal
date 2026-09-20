---
name: ticket-stop
description: Stop the running Ops Journal ticket in this terminal — closes the timed segment (tokens, commits, files measured from the transcript and git), then writes one closing journal entry and refreshes where-we-are from your own knowledge of the session. Stop is a pause; the ticket stays open. Use when the user says "stop ticket", "stop 049", "/ticket-stop", "pause this", or is done for now.
---

# Stop ticket

1. Close the segment (id optional; defaults to the ticket running on this session):

```bash
ops stop [<id>]
```

   Read the printed `segment`: duration, `usage` (tokens, turns, tool calls), `commits`. Then `ops show <id>` for `open_flags` (earlier watch-for items with ids) and `prs`.
2. Run `ops project show <project-name>` (name is in `ops show`) and read `agreements`. If this session broke one, say so in `watch_for` as "Broke agreement A<n>: <rule>".
3. Write ONE closing entry from your own knowledge of this session. Truth rules: describe only what happened in this session; files and commits come from the segment, not memory; leave out anything you are unsure happened here.

```bash
ops journal <id> --json '{"headline":"<event + significance, one line>","body":"<what happened, concretely: ids, counts, quoted decisions>","loop_step":"<ticket|branch|work|commit|PR|review|merge>","lessons":["<true on another project too>"],"watch_for":"<thing the builder did not notice, or null>","waiting_on":"<the one thing only the user can do, or null>","resolved":"<earlier flag this closed, or null>","resolves":["<ids of open flags this closed, from `ops show`, or empty>"],"provenance":"model"}'
```

3. Refresh the rolling state in one paragraph, plain and specific:

```bash
ops where <id> "<where we are: what is done, what is next, what is blocked>"
```

4. Reply with three lines: duration and tokens for the segment, the headline you wrote, and where we are. Nothing else.
