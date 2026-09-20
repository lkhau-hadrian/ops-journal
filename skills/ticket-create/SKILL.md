---
name: ticket-create
description: Create an Ops Journal ticket from the terminal — capture the situation (what, who asked, where it came from, when it's due), resources, and screenshots at the moment work arrives. Creating does NOT start the clock. Use when the user says "create ticket", "new ticket", "/ticket-create", or describes new work that came in from Jira, GitHub, Slack, or a hallway ask.
---

# Create ticket

A ticket is the unit of work. Creating it captures context only; `ticket-start` begins a timed segment later.

1. Gather what you don't have. Ask at most one round of questions, only for what the user did not already say: title, the situation (who asked, where it came from, what is due when), links or file paths, and any screenshot paths. If the user pasted context, use it as-is.
2. Run, filling only the flags you have:

```bash
ops create "<title>" --situation "<situation>" [--project <name>] [--alias PROJ-123] [--alias gh#42] [--priority P0|P1|P2|P3] [--urgency now|today|week|later] [--resource <url-or-path>]... [--note "<text>"]... [--file <path>]...
```

   `--project` is optional; tickets can be dragged under a project in the app later. `--file` copies screenshots or docs into the ticket's artifact folder. Repeat `--resource`, `--note`, `--file`, `--alias` as needed.
3. Reply with one line: the ticket id, title, and `ops start <id>` as the way to begin. Do not start it.
