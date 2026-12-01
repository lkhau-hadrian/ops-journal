# What Mission Control is for (draft, gh#402)

A draft for Lannon to change. It names the six things MC is for. `ops audit` reads this file: each purpose's `Rows:`
patterns map rows of `docs/trim-audit.html` to it, and a row that no pattern matches maps to none. Only rows that map
to none can be suggested for a cut. Edit the list and run `ops audit` again.

Each pattern is matched against a row's id (`v2 page /flow`, `v2 api /api/prs`, `heartbeat job crew`) or its file
(`v2/src/components/bell.tsx`). `*` stays within one path segment and `**` crosses them. A component's file also
covers its polls. The first purpose that matches wins.

## 1. See the work

Each department's Gantt from Jira, the flow map of everything moving, and one ticket's page with its stages.

Rows: `v2 page /`, `v2 page /d/[dept]`, `v2 page /t/[dept]/[key]`, `v2 page /flow`, `v2 tab /t/[dept]/[key]?view=stages`, `v2 tab /t/[dept]/[key]?tab=map`, `v2 tab / · **`, `v2 tab /flow · **`, `src/components/pm/**`, `v2/src/components/board.tsx`, `v2/src/components/gantt-tab.tsx`, `v2/src/components/flow-map.tsx`, `v2/src/components/flow-canvas.tsx`, `v2/src/components/flow-header.tsx`, `v2/src/components/flow-slot.tsx`, `v2/src/components/flow-panels/parts.tsx`, `v2/src/components/flow-panels/project.tsx`, `v2/src/components/flow-panels/epic.tsx`, `v2/src/components/flow-panels/issue.tsx`, `v2/src/components/on-screen.tsx`, `v2/src/components/live-map.tsx`, `v2/src/components/stage-map.tsx`, `v2/src/components/nav.tsx`, `v2/src/components/drawer.tsx`, `v2/src/components/canvas.tsx`, `v2/src/components/status-dot.tsx`, `v2/src/components/recent-panel.tsx`, `v2 api /api/pm/**`, `v2 api /api/pm-sessions`, `v2 api /api/flow`, `v2 api /api/app`

## 2. Run the agents

Launch, watch and talk to the seats doing the work: the control room, the terminal, the conversation and the build loop.

Rows: `v2 page /org`, `v2 tab /t/[dept]/[key]?tab=loop`, `v2/src/components/control-room.tsx`, `v2/src/components/flow-panels/seat.tsx`, `v2/src/components/terminal.tsx`, `v2/src/components/conversation.tsx`, `v2/src/components/seat-peek.tsx`, `v2/src/components/windows-panel.tsx`, `v2/src/components/loop-*.tsx`, `v2/src/components/ask-*.tsx`, `v2/src/components/preview-frame.tsx`, `v2 api /api/launch`, `v2 api /api/session/**`, `v2 api /api/term/**`, `v2 api /api/agents`, `v2 api /api/resume`, `v2 api /api/seat/**`, `v2 api /api/windows`, `v2 api /api/loop/**`, `v2 api /api/crew/**`, `v2 api /api/answer`, `v2 api /api/requests`, `v2 api /api/files/**`, `heartbeat job crew`, `heartbeat job windows`, `heartbeat job unsent`, `heartbeat job undelivered`, `heartbeat job revive`, `heartbeat job doorbells`, `heartbeat job expire`

## 3. Plan before building

The Workshop: the plan, the kick-off, the steps and their time, the epic's roadmap and the north star.

Rows: `v2 tab /t/[dept]/[key]?view=kickoff`, `v2 tab /t/[dept]/[key]?tab=plan`, `v2 tab /t/[dept]/[key] · **`, `v2/src/components/workshop*.tsx`, `v2/src/components/plan-*.tsx`, `v2/src/components/proposal.tsx`, `v2/src/components/roadmap-gantt.tsx`, `v2/src/components/northstar-view.tsx`, `v2/src/components/mc-epic.tsx`, `v2/src/components/director-workshop.tsx`, `v2 api /api/workshop/**`, `v2 api /api/plan/**`, `v2 api /api/kickoff/**`, `v2 api /api/auto/**`, `v2 api /api/roadmap/**`, `v2 api /api/director`, `heartbeat job roadmap-keep`, `heartbeat job floor`

## 4. Hear where things are, and what needs you

The reporting chain and Needs you: reports up to the directors and the VP, Lannon's asks walking down and back, the bell, the inbox, and everything waiting on his approval.

Rows: `v2 page /chain`, `v2 page /chain/**`, `v2/src/components/chain-page.tsx`, `v2 api /api/chain/**`, `v2 page /approve`, `v2 page /approve/**`, `v2/src/components/approve-list.tsx`, `v2 api /api/approve`, `v2/src/components/lead.tsx`, `v2/src/components/report-on.tsx`, `v2/src/components/inbox-panel.tsx`, `v2/src/components/flow-panels/inbox.tsx`, `v2/src/components/bell.tsx`, `v2/src/components/meeting-end.tsx`, `v2/src/components/last-thursday.tsx`, `v2/src/components/suggest-band.tsx`, `v2 api /api/lead/**`, `v2 api /api/report-on`, `v2 api /api/report/**`, `v2 api /api/manager/**`, `v2 api /api/inbox`, `v2 api /api/unsent`, `v2 api /api/undelivered`, `v2 api /api/pings`, `heartbeat job chain`, `heartbeat job requests`, `heartbeat job boards`

## 5. Ship it

Every open PR, what it waits on, and whether it's ready to merge.

Rows: `v2 page /prs`, `v2/src/components/prs-board.tsx`, `v2/src/components/branch-filter.tsx`, `v2 api /api/prs`, `v2 api /api/branches`, `heartbeat job coderabbit`

## 6. Keep the record

The field journal, the living docs and write-ups, and the blueprint: what happened, what was decided, and why.

Rows: `v2 page /docs`, `v2 page /docs/**`, `v2 page /blueprint`, `v2 tab /t/[dept]/[key]?tab=writeup`, `v2/src/components/doc*.tsx`, `v2/src/components/writeup-pane.tsx`, `v2/src/components/ink-layer.tsx`, `v2/src/components/sketch-layer.tsx`, `v2/src/components/verify-mark.tsx`, `src/components/markdown.tsx`, `v2 api /api/docs`, `v2 api /api/docs/**`, `v2 api /api/ink/**`, `v2 api /api/sketch`, `v2 api /api/sketch/**`, `heartbeat job journal`, `heartbeat job writeups`, `heartbeat job docs-facts`, `heartbeat job thursday-tags`, `heartbeat job docs-snapshot`, `heartbeat job blueprint-news`, `heartbeat job pull`

## Mapped to none, on purpose

- **v1, the :3002 app.** Every page, panel, poll and route. v2 replaced it, and nothing serves it now. Its shared pieces stay off this list, because they are v2's rows too: the Gantt tracker (`src/components/pm/`) and `markdown.tsx`. `MC Pad.app` still calls `localhost:3002/api/pad/`, which nothing answers.
- **The design lab** (`v2 page /lab`, `ticket-map.tsx`): fake tickets for shaping the ticket map before it was wired.
  `v2 page /lab/workshop` is the Workshop speed lab (gh#395), a measuring page, not one Lannon uses.
- **`v2 page /docs/waiting`** is matched by `/docs/**` above. Unmap it if the waiting list has served its turn.
