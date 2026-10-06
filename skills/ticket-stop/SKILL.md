---
name: ticket-stop
description: Stop the running Ops Journal ticket in this terminal — closes the timed segment (tokens, commits, files measured from the transcript and git), then writes one closing journal entry and refreshes where-we-are from your own knowledge of the session. Stop is a pause; the ticket stays open. Use when the user says "stop ticket", "stop 049", "/ticket-stop", "pause this", or is done for now.
---

# Stop ticket

**You may not need this.** The heartbeat expires a segment that has gone quiet for
`OPS_IDLE_MINUTES` (default 300, five hours) and dates the end to the last real activity — last
transcript write or last commit — so a forgotten stop no longer bills a night or a
weekend. Use `ops stop` when you want the segment closed *now*, with a closing journal
entry written while the work is fresh in your head. That last part is the reason to keep
using it: idle expiry closes the clock honestly, but it writes no summary.

1. Close the segment (id optional; defaults to the ticket running on this session):

```bash
ops stop [<id>]
```

   Read the printed `segment`: duration, `usage` (tokens, turns, tool calls), `commits`. Then `ops show <id>` for `open_flags` (earlier watch-for items with ids) and `prs`.
2. Run `ops project show <project-name>` (name is in `ops show`) and read `agreements`. If this session broke one, say so in `watch_for` as "Broke agreement A<n>: <rule>".

   **Voice.** The entry is for Lannon, scanning later to remember where things stand. Headline: one plain sentence, no semicolons, no ids. Body: 2 to 4 sentences of facts he might forget (who said what, what was decided, which PR). Nothing about the session, turns, tokens or effort; the segment already records those. `lessons`: usually empty; one only if it would change how he works next time. `waiting_on`: one person, one action, or null. `resolved`: null; put flag ids in `resolves`. Read the headline and waiting_on aloud: if they would not make sense texted with no context, rewrite them.
3. Write ONE closing entry from your own knowledge of this session. Truth rules: describe only what happened in this session; files and commits come from the segment, not memory; leave out anything you are unsure happened here. For `code_notes`, list every file this session changed; take the +/- counts from `git diff --numstat <segment.git_start_sha>` (and `wc -l` for untracked files), never from memory.

```bash
ops journal <id> --json '{"headline":"<one plain sentence: what happened>","body":"<2-4 sentences of facts Lannon might forget, or empty>","loop_step":"<ticket|branch|work|commit|PR|review|merge>","lessons":[],"watch_for":"<one sentence only if something will bite tomorrow, else null>","waiting_on":"<one person, one action, or null>","resolved":null,"resolves":["<ids of open flags this closed, from `ops show`, or empty>"],"provenance":"model","code_notes":[{"path":"<repo-relative file this session changed>","added":<lines added per git>,"removed":<lines removed per git>,"why":"<one plain sentence: what the file now does differently and why it matters>"}]}'
```

3. Refresh the rolling state in one paragraph, plain and specific:

```bash
ops where <id> "<where we are: what is done, what is next, what is blocked>"
```

4. Reply with three lines: duration and tokens for the segment, the headline you wrote, and where we are. Nothing else.
