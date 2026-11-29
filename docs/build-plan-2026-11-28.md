<!-- The 28 Nov 2026 deep-dive build plan for #189-#195, #199, #200, written against main at 423c7c9. GitHub sub-issues #204-#246 were opened from the first draft; this revision is the reference for order, cuts and risks. Issue numbers in it are its own sub-task ids (e.g. 190-4), not GitHub numbers. -->

# Mission Control: the build plan for #189–#195, #199, #200 (28 Nov 2026)

I re-read this against `main` at **423c7c9**. Main moved four times while I worked, so check this state before creating issues:

| Merged today | PR | What landed | Over the 600-line budget? |
|---|---|---|---|
| #189 production build and Update chip | #196 | `src/cli/app-serve.ts`, `src/lib/app-release.ts`, `ops app update/status`, `/api/app`, `nav.tsx` UpdateChip, `v2/src/lib/view-keep.ts`, `app-version.ts` | **Yes: 891 lines in one PR** |
| #194 running state | #197 | `liveAgents` counts plain sessions; `expireIdle` skips open windows; `reopenIdleClosed` | No (216) |
| #190 piece 1 | #198 | `docs/ink-at-every-size.md` (the design note), `src/lib/ink-anchor.ts`, `BlockAt` and `cleanAt` in `doc-ink.ts` | Note and code in one PR |
| #193 piece 1 | #202 | `docs/ticket-workshop.md` and wireframes HTML, `plan-agents.ts`, `plan-time.ts`, `auto.ts`, `kickoff.ts`, `toVerify` and `Plan.agents` in `plan.ts` | Note and code in one PR |

| Still in flight (worktrees) | State when I looked |
|---|---|
| `~/repos/ops-journal-v2-191` | 15 files, +497/−113, plus a new `src/lib/plan-serial.ts`. Plan key is `GH#<n>`; `issueLaunch`, `issuePlansFirst`, `Serial`. **It must rebase on #202**: both change `plan.ts` (`Plan`, `PlanCrew`, `readPlan`). |
| `~/repos/ops-journal-v2-199` | `revive.ts`, `revive-beat.ts`, `life.ts`, `tmux.ts`, `agents-live.ts`, `heartbeat.ts`, plus a new test file |
| `~/repos/ops-journal-v2-200` | new `v2/src/components/status-dot.tsx` and `v2/src/lib/status-dot.ts`; edits to `flow-map.tsx`, `conversation.tsx`, `terminal.tsx`, `windows-panel.tsx`, `globals.css` |
| #195 | no worktree yet |

**Shorthand used in every sub-task**
- **Std:** `npm test` passes; `npx tsc --noEmit -p .` exits 0; `cd v2 && npx tsc --noEmit` exits 0.
- **Shots:** screenshots at the middle-panel width, 1512 and 1920, in light and dark, attached to the PR. They are taken on a spare port (`cd v2 && npx next dev -p 31xx`) against copies of `~/.ops`. Since #189, `:3010` is never restarted for this.

**Rules every sub-task keeps** (not repeated in each "Do not touch"):
- Merging is Lannon's word. Plan and roadmap approval are his.
- Storage is local under `~/.ops`.
- Client components never import `store.ts`, `harvest.ts` or `repo.ts`.
- Node modules only in route handlers and server files.
- Console design: graphite sidebar, white workspace, 1px rules, system fonts, no radii.
- Stored section HTML is never rewritten by ink.

---

## 1. Shared foundations (built once; other sub-tasks point here)

| ID | What | Used by | Status |
|---|---|---|---|
| **F1** | `<StatusDot>`, one status LED component | #200, the #193 agent graph (193-4), #195 PM Workshop (195-5), the Workshop shell (F7) | in flight (= 200-1) |
| **F2** | Plans keyed by any ticket: Jira key or `GH#<n>`, with a URL form `gh-<n>` | #191, #193 (a Workshop for MC issues), #192 (write-ups for MC issues) | in flight (= 191-1) |
| **F3** | Ink saves that never drop another view's marks | #190 (every piece after 190-3), #192 (ink on parts), #193-14 | new |
| **F4** | Framework part markup: `data-part` and `data-ink` blocks | #192 (all), #190 (block finder treats them as blocks), `ops doc edit --part` | new |
| **F5** | A section updates in place with no page reload | #192 (doc panel beside the terminal), #189 (doc updates no longer need any reload) | new |
| **F6** | Live pictures at serve time (plan or roadmap SVG put into a section when it's served) | #192 (plan and design parts), #195-8 (roadmap part) | new |
| **F7** | Workshop shell plus proposal card (Approve / Change… for any revisioned proposal) | #193 (every view), #195 (PM Workshop) | new (splits #193 note piece 2) |
| **F8** | The "to verify" marker for a plan or a roadmap | #193, #195 | new (generalises #193 note piece 4) |
| **F9** | The estimate pool (`pool-read.ts`) | #193 timeline, #195 date estimates | new (pulled out of #193 note piece 3) |
| **F10** | An issue's serial run read as an orchestration (cap 1, serial) | #191 and #193 agreeing on MC issues | new, after 191 merges |

### F1 · A status LED on every seat (= 200-1, in flight)
- **Title:** Every seat shows one status dot: green breathing when working, red flashing gently when stuck.
- **Epic:** #200 (foundation for #193 and #195)
- **Depends on:** none
- **What to build:**
  - `v2/src/lib/status-dot.ts`: a pure `dotOf(seat)` that maps `state` and `stuck` to working, stuck, waiting, idle, off or none.
  - `v2/src/components/status-dot.tsx`: `<StatusDot state stuck />` with a fixed-size slot, the word beside it, and theme tokens (`--ok`, `--late`, `--warn`, `--ink-3`).
  - Used on map cards, the seat panel's `fm-p-st`, the chat and terminal header, and the Windows tab. The `fm-breathe` border on working cards goes.
  - Under `prefers-reduced-motion`: no animation, and red shows a "!".
  - The card tooltip spells out "No session yet" against "Not running". This finishes #194's leaf-words item.
- **Files:** new `v2/src/lib/status-dot.ts`, `v2/src/components/status-dot.tsx`, `v2/src/lib/__tests__/status-dot.test.ts`. Changed `flow-map.tsx` (`STATE_WORD` use), `conversation.tsx`, `terminal.tsx`, `windows-panel.tsx`, `globals.css`.
- **Acceptance criteria:**
  - Unit test: each state and stuck combination maps to exactly one dot.
  - `grep -n "fm-breathe" v2/src/app/globals.css` shows no rule on `.fm-card.s-working`.
  - With reduced motion emulated in Playwright, the dot's computed `animation-name` is `none`.
  - A card's bounding box doesn't change between working and stuck.
  - Std + Shots of a map with one seat in each state.
- **Do not touch:** `agents-live.ts`, `flow.ts` (display only).
- **Size:** M
- **Risk:** `flow-map.tsx` is a hot file (F7, F8 and 193-11 touch it later). Merge this first, and keep the change to the card's state row.

### F2 · Plans for Mission Control's own issues (= 191-1, in flight)
Specified under #191 as 191-1. The foundation part:
- the plan key `GH#<n>` (`ISSUE_KEY`, `issueOf` in `plan.ts`);
- `/api/plan/[key]` accepting it;
- a URL form `gh-<n>` that both page routes accept (`#` is a URL fragment, so `GH#191` can't sit in a path).

### F3 · Ink saves never drop another view's marks
- **Title:** Drawing in the middle panel and in full view at the same time never loses a mark.
- **Epic:** #190 (foundation)
- **Depends on:** none
- **What to build:**
  - **The bug today.** `useInk` (`doc-ink-layer.tsx`) PUTs the whole set `{shapes}`, and `saveInk` (`docs.ts`) writes it whole with no revision check. Two views of one doc (the drawer's `DocPanel` and `/docs`, which is the point of #190) are last-writer-wins: each save deletes the other view's new marks. They survive only in `ink.log.jsonl`.
  - Move `readInk` and `saveInk` into a new `src/lib/ink-store.ts`, as ink note §8.2 plans (the lock, `rev`, `.log.jsonl`, `cleanInk`). `docs.ts` re-exports them so callers don't change. `OPS_INK` moves the root for tests.
  - A save carries `{ base: rev, added, changed, removed }` (`inkDiff` already computes this) rather than the whole set. The store applies it onto the current set under the lock.
  - A removal of an id the server never had is ignored. A change to a mark someone else deleted since is kept as a re-add, logged as "restored by an edit".
  - The reply returns the merged set and its `rev`. `useInk` takes in the other view's marks without disturbing the undo stack.
  - The old whole-set PUT (including the `sendBeacon` on leaving) is still accepted. It is read as a diff against the set it last saw, so an old page open across an #189 swap can't wipe marks.
- **Files:** new `src/lib/ink-store.ts`, `src/lib/__tests__/ink-store.test.ts`. Changed `src/lib/docs.ts` (`readInk`, `saveInk` delegate), `v2/src/components/doc-ink-layer.tsx` (`useInk`), `v2/src/app/api/docs/[dept]/[doc]/ink/route.ts`.
- **Acceptance criteria:**
  - Test: two clients at rev 5 each add one mark. Both saves succeed, and the file holds both marks at rev 7.
  - Test: client A erases mark X while B moves X. The result keeps X moved, and the log records both.
  - Test: an old-style whole-set PUT missing a mark another client added does not remove that mark.
  - Hash test: every `s/*/v*.html` under a temp `OPS_DOCS` is unchanged after 50 random saves.
  - Std
- **Do not touch:** the ink file's shape on disk (`{rev, at, shapes}`), section HTML.
- **Size:** M
- **Risk:** a merge bug could duplicate marks. Ids are unique (`newInkId`), and the store de-duplicates by id. The log keeps every stroke, so nothing is lost even on a bug.

### F4 · The framework's parts, as markup
- **Title:** Every write-up's parts are marked, so they can be found, edited one at a time, and inked.
- **Epic:** #192 (foundation)
- **Depends on:** none
- **What to build:**
  - New `src/lib/doc-parts.ts`, pure and client-safe:
    - `PARTS = ["stands","needs","plan","design","changes","decisions","risks","score"]` with their titles, in the issue's order;
    - `partHtml(id, inner)` emits `<section data-part="<id>" data-ink="part:<id>"><h2>…</h2>…</section>`;
    - `partsOf(html)` returns each part's inner HTML;
    - `withPart(html, id, inner)` replaces one part, or inserts it in order;
    - `partHash(inner)` is the text fingerprint, reusing `fingerprint` from `ink-anchor.ts`.
  - A missing part is simply absent: "a part with nothing in it is left out".
  - `KIT_CSS` (`doc-kit.ts`) gets the part styles in the running-doc look.
- **Files:** new `src/lib/doc-parts.ts`, `src/lib/__tests__/doc-parts.test.ts`. Changed `src/lib/doc-kit.ts` (CSS only).
- **Acceptance criteria:**
  - Test: `withPart(withPart(x,"risks",a),"stands",b)` puts stands before risks, and `partsOf` returns exactly a and b.
  - Test: `withPart` leaves every byte outside the target part unchanged.
  - Test: a page with no parts returns `{}` from `partsOf` and is otherwise untouched.
  - Std
- **Do not touch:** `CHAPTERS` (the five chapters stay; parts live inside a section, not instead of chapters).
- **Size:** S
- **Risk:** regex parsing of agent HTML. Parts are only ever written by `doc-parts.ts` itself, so it parses only its own markup. Hand-written HTML is never parsed for parts.

### F5 · A section updates in place, with no page reload
- **Title:** When an agent changes a section, the doc beside the terminal shows it within seconds, at the same scroll, with "Updated · just now".
- **Epic:** #192 (also #189)
- **Depends on:** 190-4 (both change `docs-reader.tsx`; land it after)
- **What to build:**
  - `DocMeta` gains `rev`, bumped in `changeDoc` (`docs.ts`) on every write.
  - `GET /api/docs/<dept>/<doc>?rev=<n>` returns `304`, or only the changed sections' metadata.
  - `DocReader` polls every 4 s while visible, on the same pattern as the flow map's poll (`flow-map.tsx` tick), and also after a failed fetch. Polls survive an #189 swap because they are plain JSON.
  - A changed section bumps only its own `SectionBlock` frame `src` (`v=`), never the page. Scroll is anchored to the block in view (`reading.current`).
  - "Updated · just now" goes in the section band for 2 minutes (the `freshHere` style).
  - A section he is editing (`editing`) or drawing on is never swapped under him. It shows "A newer version is ready · Show it".
- **Files:** changed `src/lib/docs.ts`, `src/lib/docs-types.ts`, `v2/src/app/api/docs/[dept]/[doc]/route.ts`, `v2/src/components/docs-reader.tsx`. New `src/lib/__tests__/doc-rev.test.ts`.
- **Acceptance criteria:**
  - Test: `appendSection` with `living` bumps `rev`, and the route with the old rev returns that one section.
  - Playwright on a spare port: with the panel open, `ops doc stand legal --text "X"`. Within 6 s the summary frame shows "X", `performance.getEntriesByType("navigation").length` is still 1, and `scrollTop` has moved under 40 px.
  - While a section is in Edit, an append to it shows the "newer version" line and doesn't reload the frame.
  - Std + Shots
- **Do not touch:** the frame helper's CSP, section files.
- **Size:** M
- **Risk:** polling load and frames flashing. One small request per 4 s per open doc; only changed frames reload; the skeleton (`dx-skel`) covers the frame for at most one load.

### F6 · Live pictures, put in when a section is served
- **Title:** A planned ticket's step graph and design show live inside its doc section, not as a screenshot.
- **Epic:** #192 (also #195)
- **Depends on:** F4, F2
- **What to build:**
  - A section may hold a placeholder `<div data-mc-live="plan:<KEY>"></div>` (or `roadmap:<EPIC>` later).
  - The section route (`v2/src/app/api/docs/[dept]/[doc]/s/[sid]/route.ts`) fills it at GET time, as it already does with `withOpenWaiting`. The stored HTML keeps the empty placeholder.
  - New `v2/src/lib/plan-svg.ts`: a pure SVG string from `plan-layout.ts` (`layoutSteps`, `layoutDesign`) and `stepState`. The box states use fixed light colours: frames are always light pages (see `doc-ink.ts` `HEX`).
  - Each box carries `data-ink="step:<id>"` or `part:<id>`, per ink note §8.3, so ink lands on boxes.
  - F5's `rev` is bumped when the plan file changes (read the plan's `written` into the section's served ETag), so a box changing state reloads the frame.
- **Files:** new `v2/src/lib/plan-svg.ts`, `v2/src/lib/__tests__/plan-svg.test.ts`. Changed the section route; `src/lib/doc-kit.ts` (a `withLive(html, fill)` helper, pure).
- **Acceptance criteria:**
  - Test: `withLive` fills only `data-mc-live` divs, and the stored version file hashes the same before and after a GET.
  - Test: the SVG for a 3-step plan has 3 `data-ink="step:S…"` groups and 2 arrows for `S2→S1`, `S3→S1`.
  - Approving the plan changes the served section's box classes on the next GET.
  - Std + Shots (one section with a live plan)
- **Do not touch:** `plan-view.tsx` (the React version stays for the app's own views).
- **Size:** M
- **Risk:** two renderers drifting (SVG string and React). Both read the same `plan-layout.ts` positions. A test compares their box coordinates.

### F7 · The Workshop shell and the proposal card
- **Title:** Clicking a task lead (or, later, a PM) opens one Workshop page, and the ticket page's three tabs become one place.
- **Epic:** #193 (also #195)
- **Depends on:** F1, F2 (191-1 merged), 193-2 (merged)
- **What to build:**
  - `GET /api/workshop/<KEY>`: the plan, `stepState`, `agentGraph`, `agentStates`, findings, revisions, and the Planner seat. It is a superset of `/api/plan/<KEY>`.
  - New `v2/src/components/workshop.tsx`: the header (key, title, due date, PRs, verify slot, auto slot) and three linked panes (graph, steps, timeline). Each pane is a slot filled by later sub-tasks, plus the inspector. Layouts for the middle panel (stacked), 1512 (two columns) and 1920 (three).
  - `ProposalCard`, split out of `PlanCard` (`plan-view.tsx`): revision, status line, Approve rN, Change…, warnings. Generic over `{ revision, status, approve(), change(note) }` so #195 reuses it.
  - `/t/<dept>/<KEY>` renders the Workshop. Stage map and loop workspace move behind "Stages" and "Loop" links. For `dept=mc`, the page no longer calls `notFound()`; it reads the issue's ticket by `gh-<n>`.
  - The map's `PlanSlot` (`flow-map.tsx`) becomes the Workshop in the drawer.
- **Files:** new `v2/src/components/workshop.tsx`, `v2/src/app/api/workshop/[key]/route.ts`, `v2/src/lib/__tests__/workshop-route.test.ts`. Changed `v2/src/components/plan-view.tsx` (split out `ProposalCard`), `v2/src/app/t/[dept]/[key]/page.tsx`, `v2/src/components/flow-map.tsx` (`PlanSlot`), `globals.css`.
- **Acceptance criteria:**
  - `curl -s localhost:31xx/api/workshop/<a planned KEY> | jq '.graph.nodes|length'` is ≥ 3.
  - `/t/legal/<KEY>` shows the Workshop header and the steps pane. `?tab=map` still reaches the stage map.
  - `/t/mc/gh-191` renders the issue's Workshop, with no 404.
  - Approve on the card runs `ops plan approve --revision <shown>`. Approving a revision that isn't current is refused (existing `plan-cli.approve` rule).
  - Std + Shots
- **Do not touch:** `plan-cli.ts` approve rules, `LoopWorkspace` internals.
- **Size:** L
- **Risk:** losing the existing Plan tab before the Workshop is whole. The steps pane reuses `PlanCard`'s graph and design unchanged, so on day one the Workshop shows everything the Plan tab did.

### F8 · The "to verify" marker
- **Title:** A plan or roadmap waiting on his approval puts a red "to verify" marker on its card, its Gantt row and the Workshop header.
- **Epic:** #193 (also #195)
- **Depends on:** F1, F7
- **What to build:**
  - `Seat.verify?: { revision; since; words }` in `flow.ts`, from `toVerify(readPlanFile(key))` (already in `plan.ts`). Later also from a roadmap.
  - Drawn on the task lead card and the Gantt-tab row (`gantt-tab.tsx`; `GanttRow.seat`). Clicking it opens the Workshop (F7) on that revision.
  - **Visibly different from F1's red stuck dot:** a steady notched corner badge with the words "Plan to verify", never a flashing dot. See §4, item 1.
  - It clears when the status leaves `proposed`. The plan file is the only source.
- **Files:** changed `v2/src/lib/flow.ts`, `v2/src/components/flow-map.tsx`, `v2/src/components/gantt-tab.tsx`, `globals.css`. Test in `v2/src/lib/__tests__/flow.test.ts`.
- **Acceptance criteria:**
  - Test: propose sets `verify` on `mgr:<KEY>` and its Gantt row. After approve, both are gone on the next `readFlow`.
  - Test: Change (status `changes`) clears it too.
  - Std + Shots
- **Do not touch:** the Needs-you line (`v2/src/lib/inbox.ts`); it stays and clears at the same moment.
- **Size:** S
- **Risk:** two red signals confused. Different shape, words always shown, steady.

### F9 · The estimate pool
- **Title:** How long similar steps and tickets took, read once and shared.
- **Epic:** #193 (also #195)
- **Depends on:** 193-2 (merged: `PoolRow` in `plan-time.ts`)
- **What to build:**
  - New `src/lib/pool-read.ts` (server): `PoolRow[]` from every crew file's loop and plan steps, through `scoreboard.ts` `rowOf` and `prs.ts` `readHistory`, with a 60 s cache.
  - A ticket-level pool for #195: per ticket, its first start to its last merge, size by sub-task count.
  - No new gh calls. Only the cached histories.
- **Files:** new `src/lib/pool-read.ts`, `src/lib/__tests__/pool-read.test.ts` (temp `OPS_HOME` with fixture crews).
- **Acceptance criteria:**
  - Test: fixtures with 6 M rows in one repo give `estimate()` with `n=6` and `history: true`.
  - Test: with no crews it returns `[]`, and `estimate` falls back to `FALLBACK` with "no history".
  - Std
- **Do not touch:** `scoreboard.ts` numbers.
- **Size:** S
- **Risk:** slow reads. 32 small files, cached.

### F10 · An issue's one-Builder run, as an orchestration
- **Title:** A Mission Control issue's plan reads as one Builder, in order, everywhere it's drawn.
- **Epic:** #191 and #193
- **Depends on:** 191-2 merged, 193-2 (merged)
- **What to build:**
  - `orchestrationOf` (`plan-agents.ts`) returns `{ cap: 1, checks: [], serial: true }` for `issueOf(key) !== null`. Today the default is cap 3, which would draw three Builder lanes for an issue.
  - `agentGraph` draws one Builder lane and no Reviewer desk for serial plans.
  - `checkAgents` refuses a cap above 1 or any checks on an issue plan. This is #193 note Q6.
- **Files:** changed `src/lib/plan-agents.ts`, `src/lib/__tests__/plan-agents.test.ts`.
- **Acceptance criteria:**
  - Test: `agentGraph` of a `GH#191` plan has exactly one lane node.
  - Test: an issue plan with `agents.cap: 2` is refused with O-ISSUE.
  - Std
- **Do not touch:** `plan-serial.ts` scheduling.
- **Size:** S
- **Risk:** small; pure.

---

## 2. Sub-tasks by epic

### #189 · Mission Control stops reloading under him (merged as PR #196)
What PR #196 covers: production build, `ops app update`, swap only after a good build, the header chip, and view hand-over for the map, the chat draft, the side panel and the open plan. What's left:

**189-1 · Update keeps his place in the doc and the terminal**
- **Epic:** #189
- **Depends on:** none
- **What to build:**
  - `DocReader` writes `{ dept, doc, section, offset }` on `BEFORE_RELOAD` (`view-keep.ts` `keep`) and restores it after the reload. Today it restores only from `location.hash`, so an Update drops him at the brief.
  - `DocPanel` keeps the picked doc (`picked`) across the reload.
  - `TerminalPane` keeps `{ticketId, segmentId}` (already in the map's `Kept.chat`) and reconnects. Check that the new process's terminal port and token are taken from `/api/term` with no "ended" flash.
- **Files:** changed `v2/src/components/docs-reader.tsx`, `v2/src/components/doc-panel.tsx`, `v2/src/components/terminal.tsx`, `v2/src/lib/view-keep.ts`. Tests in `v2/src/lib/__tests__/app-version.test.ts` or a new `view-keep.test.ts`.
- **Acceptance criteria:**
  - Test: `keep` then `take` of the doc place round-trips, and one older than `KEEP_MS` is ignored.
  - On a spare app-serve (`MC_PORT=31xx OPS_APP_DIR=<tmp>`): scroll a doc to section 4, run `ops app update`, and press Update. After the reload the same section is at the top, within 1 section.
  - An open terminal shows "live" again within 10 s of the swap, with no "ended" phase.
  - Std + Shots
- **Do not touch:** `app-serve.ts` swap logic.
- **Size:** S
- **Risk:** restoring to the wrong doc. `take` checks the path and age.

**189-2 · Agents never restart the app**
- **Epic:** #189
- **Depends on:** none
- **What to build:**
  - One rule in `agents/mc-manager.md`, `project-manager.md` and `director.md`: after a merge, restart only the heartbeat job. Never `launchctl kickstart com.opsjournal.mc-v2-app`. The app updates on his chip or `ops app update` when he asks.
  - Today this rule exists only in a Claude memory file in another project.
  - `ops doctor` warns when `scripts/service/app-v2.sh` doesn't exec `app-serve.ts`, or when the plist points at another checkout.
- **Files:** changed `agents/mc-manager.md`, `agents/project-manager.md`, `agents/director.md`, `src/cli/ops.ts` (doctor only).
- **Acceptance criteria:**
  - `grep -n "kickstart" agents/*.md` finds the rule in all three files.
  - `ops doctor` with a temp script running `next dev` prints the warning and exits 0.
  - Std
- **Do not touch:** the heartbeat service.
- **Size:** S
- **Risk:** none.

**189-3 · An update without a reload where it can (defer)**
- **Epic:** #189
- **Depends on:** 189-1
- **What to build:**
  - An `MC_API` compatibility number in `app-release.ts`, bumped by hand when an API shape changes.
  - Same number: the chip says "Updated", and the page carries on with the old code on the new server. Its polls are plain JSON. It reloads with the view kept on his next navigation.
  - Different number: today's reload with the view kept.
- **Files:** `src/lib/app-release.ts`, `v2/src/app/api/app/route.ts`, `v2/src/lib/app-version.ts`, `v2/src/components/nav.tsx`.
- **Acceptance criteria:**
  - Test: `chipOf` with an equal API number gives state "updated" and no reload.
  - A swap with an equal number leaves `performance.getEntriesByType("navigation").length` at 1.
  - Std
- **Do not touch:** the swap logic.
- **Size:** S
- **Risk:** old client code against a new server. That's why this is deferred (§4).

### #194 · The map says not running while sessions are working (merged as PR #197)
**194-1 · Running sessions read as running (done)**
- **Epic:** #194
- **Depends on:** none
- **Covered by PR #197:**
  - `liveAgents` counts plain launched segments as kind `session`;
  - `expireIdle` skips a pane that is open (or that tmux couldn't answer for);
  - a one-time `reopenIdleClosed` repair, run from `heartbeat.ts`.
- **Left over:** the card tooltip words ("No session yet" against "Not running"), folded into F1 (200-1).
- **Acceptance criteria (check after merge):**
  - `curl -s localhost:3010/api/flow | jq '[.seats[]|select(.kind=="issue")|{t:.title,live,state}]'` shows the open issue sessions `live: true`.
  - A second heartbeat run logs no new repair.
  - Std
- **Size:** M
- **Risk:** covered by its own `open-window-idle.test.ts`.

### #199 · Revive catches what last night missed
**199-1 · Restart a Claude that can't read its settings, wake a seat stuck thinking, check all seats after sleep (in flight)**
- **Epic:** #199
- **Depends on:** none
- **What to build:** what the issue lists:
  - a `RESTART` pattern list beside `FATAL` and `LOGIN` in `revive.ts`;
  - one carry-on, then `/exit` and `claude --resume <session>` with the seat's own flags (`seatDeny()` for loop seats), at most once per hour per seat, logged on the ticket; a ping if it's still failing;
  - a spinner with no transcript writes for 45 min counts as hung (not a `⎿` running line or "Running…"): Escape, then the carry-on;
  - a wall-clock jump of more than 15 min since the last beat checks every live seat in that beat.
- **Files:** `src/lib/revive.ts`, `revive-beat.ts`, `life.ts`, `tmux.ts`, `agents-live.ts`, `src/cli/heartbeat.ts`, tests (as in its worktree).
- **Acceptance criteria:** the issue's four ACs, each as a unit test with a fake pane and transcript. Std.
- **Do not touch:** #114's carry-on, fatal and login rules.
- **Size:** M (check that the worktree is under 600 lines)
- **Risk:** a restart in the wrong window, or a restart loop. Restart targets the seat's own `mc-*` session by label (`term-target.ts`), and the hourly cap is a test.

### #190 · Ink that stays on its words at every size
The pieces follow `docs/ink-at-every-size.md` §10, which is merged.

**190-1 · Design note (done, in PR #198)**
- The note merged together with piece 1, so "note first, reviewed before code" was skipped.
- **Before 190-4 starts,** Lannon answers or accepts the note's §13 Q1–Q10. Most important: Q1, drawing in the middle panel (default: allowed), and Q7, which "PR view" he means (default: `/prs`).

**190-2 · Anchors, pure (done, in PR #198):** `ink-anchor.ts`, `BlockAt` and `cleanAt`.

**190-3 · The frame says where its blocks are**
- **Epic:** #190
- **Depends on:** none (merged pieces)
- **What to build:**
  - New `src/lib/ink-blocks.ts`: `blockIndex(root)` per note §2.1.
    - Blocks are p, li, h*, tr, blockquote, pre, figure, img and svg, card classes, and any `[data-ink]`.
    - Wrappers over 80% of the page height are skipped.
    - Each block gets a key path `tag:n>tag:n`, `fingerprint` and opening words.
    - The function is self-contained, so `toString()` can be put into the frame.
  - The helper in `v2/src/lib/doc-frame.ts` posts `{t:"blocks", blocks, w}` after its height message and on resize.
  - It answers `{t:"words"}` and `{t:"rects"}` (§2.2).
- **Files:** new `src/lib/ink-blocks.ts`, `src/lib/__tests__/ink-blocks.test.ts`. Changed `v2/src/lib/doc-frame.ts`.
- **Acceptance criteria:**
  - Test: on a fake tree, keys and fingerprints are stable, cards count as blocks, and wrappers are skipped.
  - Test: `new Function("return " + blockIndex.toString())()` gives the same result as calling it directly.
  - The served section still carries `FRAME_CSP` unchanged (string equality test).
  - Std
- **Do not touch:** section HTML on disk, `FRAME_CSP`.
- **Size:** M
- **Risk:** helper bloat or CSP breakage. The CSP string is asserted.

**190-4 · The reader places marks by block, and every page reflows**
- **Epic:** #190
- **Depends on:** 190-3, F3
- **What to build:**
  - Surfaces in `InkLayer` (§8.1, `FrameSurface`).
  - New marks get `at` at pen-up, at any size.
  - `flows()` in `docs-reader.tsx` no longer checks `inked`.
  - Marks are re-placed when blocks and rects arrive (`ink-anchor.ts` `findBlock`, `placeOn`).
  - The pen no longer re-lays the pages (the `wasFlow` effect goes).
  - Old marks without `at` draw by section, on sections kept fixed.
- **Files:** changed `v2/src/components/docs-reader.tsx`, `v2/src/components/doc-ink-layer.tsx`. Tests in `src/lib/__tests__/ink-anchor.test.ts` (placement cases).
- **Acceptance criteria:**
  - On a fixture doc on a spare port: a pen stroke over paragraph 2 at 1920, then the drawer at the middle panel width. The section frame width equals the pane width, and the stroke's box is inside paragraph 2's reported box.
  - A doc with only old ink shows its marks where they were, at 1920.
  - Std + Shots
- **Do not touch:** `asWritten` rules (that's Q10's follow-up).
- **Size:** L
- **Risk:** marks jumping during load. Marks hold their section placement until blocks report.

**190-5 · Old ink converts**
- **Epic:** #190
- **Depends on:** 190-4
- **What to build:**
  - `drawnOn(mark)` finds the version a mark was drawn on, from `ink.log.jsonl` and the section's versions.
  - The section route accepts `?as=<n>` to serve that version.
  - Hidden measuring frames give block boxes, and one save writes `at` on every old mark (§4).
- **Files:** `src/lib/ink-anchor.ts` or a new `ink-convert.ts`, the section route, `docs-reader.tsx`, tests.
- **Acceptance criteria:**
  - Test: a converted mark on a fixture page places within 0.5 px of `placed()`.
  - On a copy of `~/.ops/docs`, each of the three real inked docs shows its marks in the same place at 1920 before and after (screenshot diff under 1%).
  - Section version hashes are unchanged.
  - Std + Shots
- **Do not touch:** section files.
- **Size:** M
- **Risk:** **losing old ink.** The conversion only adds `at`. The section anchor stays, `cleanAt` drops a bad `at` and keeps the mark, and it runs on a copy first (note §11).

**190-6 · The small view: ticks and gone blocks**
- **Epic:** #190
- **Depends on:** 190-4
- **What to build:**
  - Marks under `TINY` show as a margin tick with a count. Margin marks are kept off the text.
  - A gone block shows a hollow tick with its card (§6.3).
  - Tapping a tick opens full view at `#m=<id>` in a new tab (Q3), with a pulse.
- **Files:** `doc-ink-layer.tsx`, `docs-reader.tsx`, `globals.css`.
- **Acceptance criteria:**
  - At the middle panel width, a sticky drawn at 1920 is a tick with count 1.
  - Clicking it opens `/docs/…#m=<id>` and the mark pulses.
  - Std + Shots
- **Size:** M
- **Risk:** low.

**190-7 · Pen first: the pen draws, a finger scrolls**
- **Epic:** #190
- **Depends on:** 190-4
- **What to build:**
  - `pointerType` palm rejection: touch is ignored while the pen tool is active, and `touch-action: pan-y` on `.dx-inksvg` replaces today's `none` (`globals.css` line 1539).
  - The stylus `touchstart`; the eraser end of the pen.
  - "Pen only", switched on the first time a pen is seen, with a toast (Q2).
  - Scroll is held while drawing, and F5 never swaps a frame under the pen.
- **Files:** `doc-ink-layer.tsx`, `globals.css`, `docs-reader.tsx`.
- **Acceptance criteria:**
  - Playwright CDP `synthesizeScrollGesture` with a touch source moves `scrollTop` by more than 100 px and adds 0 marks.
  - A synthetic `pointerType: "pen"` stroke adds 1 mark.
  - Lannon confirms on his pad.
  - Std + Shots
- **Size:** S
- **Risk:** blocking mouse drawing. Mouse still draws when Pen only is off (test).

**190-8 · One ink layer for any view**
- **Epic:** #190
- **Depends on:** F3, 190-4
- **What to build:**
  - `DomSurface` (reads blocks with `blockIndex` directly and words with the Range API).
  - `<Inked view=…>` wrapper.
  - `GET|PUT /api/ink/<view>` for `plan/<KEY>`, `report-on/<id>`, `report/<SUB>/<id>`, `prs`, through F3's store.
  - The folded toolbar for narrow hosts, and the dark-ground colours (§8.4).
  - `doc-ink-layer.tsx` is renamed to `ink-layer.tsx` with the same exports.
- **Files:** new `v2/src/components/inked.tsx`, `v2/src/app/api/ink/[...view]/route.ts`. Renamed `v2/src/components/ink-layer.tsx`; imports updated in `docs-reader.tsx`.
- **Acceptance criteria:**
  - A test refuses a view outside the four patterns (400).
  - An `<Inked>` story page on a spare port draws, reloads and keeps the mark.
  - Std + Shots
- **Size:** M
- **Risk:** path traversal in the view name. The route checks against a whitelist regex.

**190-9 · Ink on the plan's pictures**
- **Epic:** #190
- **Depends on:** 190-8 (and F7 if it has landed: then the Workshop is the host)
- **What to build:**
  - `data-ink` keys on `PlanGraph` and `DesignPicture` boxes, the summary, warnings and `PlanScoreboard` rows (`step:<id>`, `part:<id>`, `score:<step>`).
  - `<Inked view="plan/<KEY>">` on the Plan tab (or the Workshop) and on the chat's plan card.
  - The tick in the compact card opens full view.
- **Files:** `v2/src/components/plan-view.tsx`, `plan-score.tsx`, `workshop.tsx` (if F7 has landed).
- **Acceptance criteria:**
  - A note on S2 at r2 is still on S2 after the Planner proposes r3 (fixture).
  - Show ink hides it.
  - Std + Shots
- **Size:** M
- **Risk:** low.

**190-10 · Ink on report previews and filed reports**
- **Epic:** #190
- **Depends on:** 190-8
- **What to build:**
  - One `PreviewFrame` with the helper and a CSP meta tag first in `srcDoc` (`sandbox="allow-scripts"`, no same-origin), used by `report-on.tsx`, `doc-panel.tsx` `AddPreview` and `meeting-end.tsx`.
  - On Add, the draft's ink is copied onto the new section in each target doc (Q5).
  - Delivery reports (`/api/report/…`) become a `DomSurface`.
- **Files:** new `v2/src/components/preview-frame.tsx`. Changed the three components above, `src/lib/report-on.ts` (`addReport` copies ink), `stage-map.tsx`, `inbox-panel.tsx`.
- **Acceptance criteria:**
  - A test asserts the preview's `srcDoc` starts with the `FRAME_CSP` meta.
  - A mark drawn on a preview is on the same words in the filed section.
  - Std + Shots
- **Size:** M
- **Risk:** loosening the sandbox. The CSP meta always comes first, and a test asserts it.

**190-11 · Ink on /prs (defer until Q7 is answered)**
- **Epic:** #190
- **Depends on:** 190-8
- **What to build:** `data-ink="pr:<repo>#<n>"`, `lane:<on>` and score rows in `prs-board.tsx`, with `<Inked view="prs">`.
- **Files:** `v2/src/components/prs-board.tsx`.
- **Acceptance criteria:** a note on a PR follows it when it moves lanes. Std + Shots.
- **Size:** S
- **Risk:** low.

**190-12 · The PDF places ink by block**
- **Epic:** #190
- **Depends on:** 190-5
- **What to build:** `inkOverlay` (`src/lib/doc-pdf.ts`) places marks via `placeOn` with the blocks measured in Playwright's page.
- **Files:** `src/lib/doc-pdf.ts`, `src/lib/__tests__/doc-pdf.test.ts`.
- **Acceptance criteria:** a fixture PDF's ink overlay box for a stroke is inside its paragraph. Std.
- **Size:** S
- **Risk:** low.

**190-13 · Size checks end to end**
- **Epic:** #190
- **Depends on:** 190-4 to 190-10
- **What to build:** `v2/e2e/ink.spec.ts` with the note's five steps, on a spare port with copied data.
- **Files:** new `v2/e2e/ink.spec.ts`, plus a config entry beside `layout.config.ts`.
- **Acceptance criteria:**
  - `npx playwright test -c v2/e2e/ink.config.ts` passes.
  - Std + Shots generated by the spec.
- **Size:** M
- **Risk:** flaky against live Jira. It uses fixtures only.

### #191 · Plan first for Mission Control's own issues
**What the in-flight Builder covers:** 191-1 and 191-2, and part of 191-3 (`issuePlansFirst` exists). It's already about 610 lines changed plus a new file, so **ask it to land 191-1 and 191-2 as two PRs**, rebased on #202.

**191-1 · `ops launch gh#N --plan` opens a Planner (= F2)**
- **Epic:** #191
- **Depends on:** none
- **What to build:**
  - The plan key `GH#<n>` (`ISSUE_KEY`, `issueOf`, `planKeyOf` in `plan.ts`).
  - `ops plan …` accepts `gh#N`. Today `plan(a)` dies on anything that isn't a Jira key (`ops.ts`, the `JIRA_KEY.test` gate).
  - `launchIssue` (`ops.ts`) with `--plan` starts a Planner on the issue's read-only worktree. `plannerBrief` reads `gh issue view` instead of Jira, and `subtasks()` is empty.
  - `/api/launch` gets `{ issue, plan }`.
  - `/api/plan/[key]` accepts `GH#n` (URL-encoded) and `gh-n`.
- **Files:** `src/lib/plan.ts`, `src/lib/plan-cli.ts`, `src/cli/ops.ts`, `v2/src/app/api/launch/route.ts`, `v2/src/app/api/plan/[key]/route.ts`, `src/lib/gh-issues.ts`, tests.
- **Acceptance criteria:**
  - `ops launch gh#191 --plan --dry` prints `would: "planner"` with an issue brief.
  - `ops plan show gh#191` works.
  - Small issues launched without `--plan` give the same `--dry` output as before (snapshot test).
  - Std
- **Do not touch:** Jira plan behaviour, stacking, the desk.
- **Size:** M
- **Risk:** Jira code paths taking a `GH#` key. `issueOf` guards `startSteps` and `dueSteps`, and `makeSubtask` is never called for an issue (approve refuses steps without a sub-task only for Jira keys).

**191-2 · Approve hands the steps to the issue's one Builder, in order**
- **Epic:** #191
- **Depends on:** 191-1
- **What to build:**
  - `plan-serial.ts`: `Serial` on `PlanCrew`. The Builder takes S1…Sn on the issue's one branch, each with its own criteria (`contractOf`).
  - The flow map's issue leaf carries `plan` (`flow.ts`), so the strip, the Planner leaf, the chat card and the Needs-you line show for issues.
  - `/api/answer` accepts the issue Planner as a target.
- **Files:** new `src/lib/plan-serial.ts` and its test. Changed `src/lib/plan-run.ts`, `src/cli/ops.ts`, `v2/src/lib/flow.ts`, `v2/src/lib/inbox.ts`, `v2/src/app/api/answer/route.ts`.
- **Acceptance criteria:**
  - Test: approve r1 on a fixture `GH#900` plan sets `serial.on = "S1"`, and the Builder brief names S1's criteria.
  - Test: S1 done moves `on` to S2.
  - `readFlow` with that plan gives the issue leaf a `plan` with 3 boxes.
  - Std + Shots of the issue leaf with a proposed plan
- **Do not touch:** `startSteps` for Jira, `plan-desk.ts`, `plan-stack.ts`.
- **Size:** L
- **Risk:** **a plan running without approval.** `serial` is set only inside `plan-cli.approve`, and a test proves a proposed `GH#` plan never sets `serial` through 10 beats.

**191-3 · Big issues plan by default, and "Plan first" in the app**
- **Epic:** #191
- **Depends on:** 191-1
- **What to build:**
  - `issuePlansFirst(body, labels)` (a "Build in pieces" heading, or the `plan` label) makes `launchIssue` start a Planner unless `--no-plan`.
  - `IssuePanel` (`flow-map.tsx`) gets "Plan first" and "Start without a plan" buttons, with the default chosen by `issuePlansFirst`.
- **Files:** `src/cli/ops.ts`, `v2/src/components/flow-map.tsx` (`IssuePanel`), `src/lib/gh-issues.ts` (body in the cache), tests.
- **Acceptance criteria:**
  - Test: a body with `## Build in pieces` returns true, and one with "build in pieces" only inside a sentence returns false.
  - `ops launch gh#193 --dry` says planner. `--no-plan` says session.
  - Std + Shots of `IssuePanel`
- **Size:** S
- **Risk:** in-flight issues (#190, #193) switching to Planners mid-work. `issueLaunch` returns "session" once a session has started (`started`).

**191-4 · "Plan this" on a task lead card (cut; replaced by 193-8 Kick off)**
- Only build it if 193-8 is more than a week out: one button calling `ops plan start <KEY> --because "Lannon pressed Plan this"`, in `SeatPanel`. **Size:** S.

### #192 · One reporting framework
**192-0 · Short design note (recommended, no code)**
- **Epic:** #192
- **Depends on:** none
- **What to build:** `docs/one-write-up.md`, settling:
  - where a ticket's living write-up lives (its project's doc, chapter `stand`, keyed by ticket key);
  - per-part ownership ("his edits win");
  - where Risks and dates come from (there's no Jira risk field);
  - the Thursday tag time;
  - how write-ups for MC issues work (no Jira).
- **Files:** new `docs/one-write-up.md`.
- **Acceptance criteria:** Lannon has commented on or approved it in the PR.
- **Size:** S
- **Risk:** none.

**192-1 = F4.**

**192-2 · The parts, filled from facts**
- **Epic:** #192
- **Depends on:** F4, F6
- **What to build:** new `src/lib/writeup.ts` (server) with `gather(key)` and `writeupHtml(facts)`.
  - **stands:** the doc's `standing` (`setStand`) and outlook.
  - **needs:** `openWaiting` and `cleared`, with Done (#163).
  - **plan and design:** live placeholders (F6) when the ticket has a plan.
  - **changes:** PRs and commits from `readPrs` and `openPrsOf`, and the loop items' PRs.
  - **decisions:** `readDecisions(key)`.
  - **risks and dates:** the Jira due date and late days (board), plus `docBrief` risks and the outlook.
  - **score:** `planScore` or `scoreOf` → `sectionHtml`.
  - Empty parts are left out.
- **Files:** new `src/lib/writeup.ts`, `src/lib/__tests__/writeup.test.ts` (readers handed in, as `report-on.ts` `Readers` does).
- **Acceptance criteria:**
  - Test: a fixture with decisions and no PRs renders the parts in order and omits changes.
  - Test: a planned ticket has `data-mc-live="plan:<KEY>"` in the plan part.
  - Std
- **Do not touch:** `report-on.ts` prompt rules.
- **Size:** M
- **Risk:** a model inventing facts. Facts come only from readers. The model writes nothing in this sub-task.

**192-3 · One living write-up per subject**
- **Epic:** #192
- **Depends on:** 192-2
- **What to build:**
  - `upsertWriteup(subject)` in `docs.ts`: like `appendSection(…, living)`, but matched by `key` plus a `writeup: true` flag, not by title (titles change).
  - A new version is written only when the HTML changed.
  - Facts refresh on each update.
  - `ops doc writeup <KEY|EPIC|dept>` lets agents and the heartbeat refresh it.
- **Files:** `src/lib/docs.ts`, `src/lib/docs-types.ts` (`Section.writeup?`), `src/cli/ops.ts`, tests in `src/lib/__tests__/docs.test.ts`.
- **Acceptance criteria:**
  - Test: two updates for ENTAPPS-117 give 1 section with 2 versions.
  - Test: an update with identical facts adds no version.
  - Std
- **Size:** M
- **Risk:** duplicate sections from title drift. Matching is by key.

**192-4 · His edits win; the agent suggests beside them**
- **Epic:** #192
- **Depends on:** 192-3
- **What to build:**
  - `SectionVersion.parts?: Record<PartId,string>` (the part hashes, F4 `partHash`).
  - Ownership rule: a part whose current hash differs from the last agent-written version's hash, in a version by `lannon` or "… on Lannon's word", is his.
  - An agent update keeps his part and writes the new text to `suggestions.json` beside the doc.
  - The reader shows a "Suggested update" note on that part, with Accept (a new version, by lannon) and Dismiss.
- **Files:** `src/lib/docs.ts`, `src/lib/docs-types.ts`, new `src/lib/doc-suggest.ts`, `v2/src/components/docs-reader.tsx`, the doc route (accept and dismiss actions), tests.
- **Acceptance criteria:**
  - Test: Lannon edits "stands", and the agent update leaves his words with 1 suggestion.
  - Test: an edit to "risks" only doesn't protect "stands".
  - Accept writes a version by lannon. Dismiss removes the suggestion.
  - Std + Shots
- **Size:** L
- **Risk:** **overwriting his words.** The merge works per part. A test runs 20 random agent updates after his edit and asserts his part's bytes are unchanged.

**192-5 · Edit a part by telling the agent**
- **Epic:** #192
- **Depends on:** 192-4
- **What to build:**
  - `ops doc edit <dept> <doc> <section> --part <id> --html <file> --because "<his words>"`: one part, through `withPart`, as a new version. `by` = `<seat> on Lannon's word`, and the part counts as his.
  - Refused from a seat without `--because`.
  - `ops doc show <dept> <doc> <section> [--part …]` prints the current text.
  - The standing instructions in `director.md`, `project-manager.md`, `task-lead.md` and `mc-manager.md`: use `ops doc edit`, never append, and reply with one line and the link.
- **Files:** `src/cli/ops.ts` (`doc(a)`), `agents/*.md`, `src/cli/__tests__/ops-doc-edit.test.ts`.
- **Acceptance criteria:**
  - `OPS_SEAT=x ops doc edit … --part stands --html f` exits non-zero ("on Lannon's word: pass --because").
  - With `--because`, one new version, and `ops doc log` shows his words.
  - `ops doc show … --part stands` prints exactly the new inner HTML.
  - Std
- **Size:** M
- **Risk:** an agent editing the wrong section. `show` comes first, and the section id is required.

**192-6 · The doc beside the terminal updates in place (uses F5)**
- **Epic:** #192
- **Depends on:** F5, 192-5
- **What to build:** F5's poll inside `DocPanel` in the drawer, with "Updated · just now" on the changed part. Ink stays on its blocks (190-4).
- **Files:** `v2/src/components/doc-panel.tsx`, small changes in `docs-reader.tsx`.
- **Acceptance criteria:**
  - Telling a PM "change Where it stands to X" in its terminal shows X in the panel within 6 s, with navigation count 1.
  - Std + Shots
- **Size:** S
- **Risk:** low.

**192-7 · "Report on…" updates the living write-up**
- **Epic:** #192
- **Depends on:** 192-3
- **What to build:** `addReport` (`report-on.ts`) writes the subject's living write-up through `upsertWriteup` (a new version), not `addSection`. The model's lines go in the stands part, under the same per-part rule (192-4 if it has landed).
- **Files:** `src/lib/report-on.ts`, `src/lib/__tests__/report-on.test.ts`, `v2/src/components/report-on.tsx` (text changes from "Add" to "Update").
- **Acceptance criteria:**
  - Test: "Report on EntApps" twice gives 1 section with 2 versions.
  - Std + Shots
- **Size:** S
- **Risk:** losing old reports. Versions keep every run.

**192-8 · Completion reports fill the same shape**
- **Epic:** #192
- **Depends on:** 192-2
- **What to build:**
  - `renderReport` (`src/lib/report.ts`) lays out a delivery report as parts: stands from `outcome` and `summary`, changes, risks from `notes`, score from checks.
  - The task lead's "ticket complete" report becomes the final version of the ticket's write-up (`task-lead.md` step 4).
- **Files:** `src/lib/report.ts`, `src/lib/__tests__/report.test.ts`, `agents/task-lead.md`.
- **Acceptance criteria:**
  - Test: `partsOf(renderReport(...))` has stands, changes and score in order.
  - Std + Shots of one report
- **Size:** M
- **Risk:** old reports. Only new ones render this way.

**192-9 · The Workshop shows the write-up**
- **Epic:** #192
- **Depends on:** F7, 192-3
- **What to build:** a "Write-up" pane in the Workshop, showing the same section frame (with ink) as the doc, so the doc, the ticket page and the completion report show the same parts in the same order.
- **Files:** `v2/src/components/workshop.tsx`.
- **Acceptance criteria:** the parts in the Workshop and in the doc section have identical `data-part` order (DOM test). Std + Shots.
- **Size:** S
- **Risk:** low.

**192-10 · Thursday snapshots**
- **Epic:** #192
- **Depends on:** 192-3
- **What to build:**
  - `SectionVersion.tag?`.
  - The heartbeat, on Thursday at 15:00 PT (the triage), tags every write-up's current version "as of Thu 26 Nov", once (`lastTriage` in `report-on.ts`).
  - History shows the tag name.
- **Files:** `src/lib/docs.ts`, `src/cli/heartbeat.ts`, `docs-reader.tsx` (history row), tests.
- **Acceptance criteria:**
  - Test: two beats on the same Thursday tag once.
  - The history row shows "as of Thu 26 Nov".
  - Std
- **Size:** S
- **Risk:** low.

### #193 · The ticket Workshop
The pieces follow `docs/ticket-workshop.md` §11, which is merged.

**193-1 · Design note (done, in PR #202)**
- Like #190, the note merged together with code.
- **Before F7 starts,** Lannon answers or accepts §13: Q1 (where the dot shows), Q3 (does every kick-off plan first), Q6 (no auto mode on MC issues) and Q8 (auto mode opens PRs).

**193-2 · Rules, pure (done, in PR #202):** `plan-agents.ts`, `plan-time.ts`, `auto.ts`, `kickoff.ts`, `toVerify`.

**193-3 = F7.**

**193-4 · The agent graph, live, with a terminal in place**
- **Epic:** #193
- **Depends on:** F7, F1
- **What to build:**
  - `layoutAgents` in `v2/src/lib/plan-layout.ts`, from `agentGraph` (`plan-agents.ts`).
  - New `v2/src/components/workshop-graph.tsx`: nodes with `<StatusDot>` from `agentStates`, and edges labelled.
  - Hovering a step lights its node and the reverse (`linked`).
  - Clicking a node opens that seat's `TerminalPane` in the Workshop's inspector.
- **Files:** new `v2/src/components/workshop-graph.tsx`. Changed `v2/src/lib/plan-layout.ts` and its test, `workshop.tsx`.
- **Acceptance criteria:**
  - Test: `layoutAgents` for 3 steps with cap 2 gives 2 lane nodes, no overlapping boxes.
  - Hovering S2 adds `.lit` to its lane node (DOM test).
  - Clicking the Reviewer node opens a terminal pane on its segment.
  - Std + Shots
- **Size:** M
- **Risk:** opening the wrong seat's terminal. Uses the seat's own segment from `flow.ts`, the same as the map.

**193-5 · The timeline**
- **Epic:** #193
- **Depends on:** F7, F9
- **What to build:**
  - New `v2/src/components/workshop-time.tsx` from `forecast` (`plan-time.ts`): bars with p25–p75 whiskers, actuals solid, the PRs-ready and merge marks, and the due-date line.
  - Tooltips name their source rows.
  - Hover is linked with the graph and the steps.
- **Files:** new `v2/src/components/workshop-time.tsx`. Changed `workshop.tsx`, the workshop route (adds `forecast`).
- **Acceptance criteria:**
  - A route test: a fixture plan with no history shows "no history" rows using `FALLBACK`.
  - The due-date line renders when `planEnd` is set.
  - Std + Shots
- **Size:** M
- **Risk:** a misleading finish date. "No history" is always shown, and unknown is never zero (`plan-time` tests).

**193-6 = F8.**

**193-7 · The kick-off from the PM: `ops kickoff`**
- **Epic:** #193
- **Depends on:** 191-1 merged, 193-2
- **What to build:**
  - New `src/lib/kickoff-read.ts` (server): the payload parts per note §2.2, from `runningDoc`, `openWaiting`, `decidedLines`, `openPrsOf`, `readReport("pm", epic)` and pings.
  - `ops kickoff <KEY> --because "<his words>"`: PM scope check (its epic only, as `ops tell`), writes `~/.ops/plans/<KEY>.kickoff.json`, then `plan-cli.start(…, kickoff)`.
  - The Planner brief gains `kickoffSection`. The task lead is told through its inbox.
  - The paragraph in `agents/project-manager.md`: "let's work on X" means `ops kickoff`.
- **Files:** new `src/lib/kickoff-read.ts` and its test. Changed `src/cli/ops.ts`, `src/lib/plan-cli.ts` (`start` takes a payload), `agents/project-manager.md`, `agents/task-lead.md`.
- **Acceptance criteria:**
  - Test: two kick-offs with the same context have the same `kickoffHash`, and the second is recorded in `also`, not as a second Planner.
  - Test: a PM outside the epic is refused.
  - `ops kickoff <KEY> --dry` prints the payload with the PM's doc lines.
  - Std
- **Do not touch:** approve.
- **Size:** L
- **Risk:** two Planners. `start` already wakes an existing Planner rather than opening one, and a test covers it.

**193-8 · Kick off from the Workshop**
- **Epic:** #193
- **Depends on:** 193-7, F7
- **What to build:**
  - `POST /api/kickoff/<KEY>` runs `ops kickoff --because "Lannon pressed Kick off in the Workshop"`.
  - The Workshop's kick-off view shows the payload preview and a box for his words.
  - With no task lead yet, the task lead opens first (Q2).
- **Files:** new `v2/src/app/api/kickoff/[key]/route.ts`. Changed `workshop.tsx`.
- **Acceptance criteria:**
  - Pressing Kick off and telling the PM give payloads with an equal `hash` (fixture).
  - `OPS_PREVIEW=1` returns 403.
  - Std + Shots
- **Size:** S
- **Risk:** a double press. The route returns `already` while a Planner is drawing.

**193-9 · Edit the orchestration before approving**
- **Epic:** #193
- **Depends on:** F7, 193-4
- **What to build:**
  - Workshop edit mode: add or remove a check (verify, second review) with an editable brief; the cap from 1 to 3; drag a dependency.
  - `ops plan edit <KEY> --edits <json> --note "…"` runs `applyEdits` then `checkPlan` and saves r+1 by `lannon-edit`. Refusals show inline. The Planner is told.
  - It becomes his own revision to approve (`toVerify` words).
- **Files:** `src/lib/plan-cli.ts` (`edit`), `src/cli/ops.ts`, `v2/src/app/api/plan/[key]/route.ts` (an edit action), `workshop.tsx`, `workshop-graph.tsx`, tests.
- **Acceptance criteria:**
  - Test: an edit making S1→S3→S1 is refused with D-ACYCLIC and the plan file is unchanged.
  - Test: a check with no criteria is refused.
  - A valid edit saves r+1 with `by: "lannon-edit"`.
  - Std + Shots
- **Size:** L
- **Risk:** an edit approving itself. Edit leaves the status `proposed`. Approve is a separate press, and a test covers it.

**193-10 · Checks that run**
- **Epic:** #193
- **Depends on:** 193-9
- **What to build:**
  - A check seat `seat:<KEY>:C<n>:check` with a read-only worktree on the step's approved head (`loop-git.ts`).
  - `ops agent check <KEY> C<n> pass|fail --why`.
  - `doneForDependents` (`plan.ts`) waits for a blocking check.
  - The check starts when its step is approved (`plan-run.ts`), with its quiet clock and triage (`plan-beat.ts`).
  - The cap comes from `orchestrationOf`.
- **Files:** `src/lib/plan-run.ts`, `src/lib/plan.ts`, `src/lib/plan-beat.ts`, `src/lib/loop-git.ts`, `src/cli/ops.ts`, tests on a temp repo.
- **Acceptance criteria:**
  - Test: a verifier after S1 starts on S1's approval, and S2 (waiting on S1) does not start until it passes.
  - Test: a fail sends S1 back to its Builder.
  - Std
- **Do not touch:** `build-loop.ts` item states.
- **Size:** L
- **Risk:** a stuck dependency chain. A check has the same quiet and triage clock as a Builder.

**193-11 · Checks on the map and the scoreboard**
- **Epic:** #193
- **Depends on:** 193-10
- **What to build:** check leaves in `flow.ts` and `flow-map.tsx` (with `StatusDot`), and check rounds in `plan-score.ts`.
- **Files:** `v2/src/lib/flow.ts`, `flow-map.tsx`, `src/lib/plan-score.ts`, tests.
- **Acceptance criteria:**
  - `readFlow` shows a `check` leaf while it runs.
  - The scoreboard row shows "check: passed".
  - Std + Shots
- **Size:** S
- **Risk:** low.

**193-12 · Auto mode: the switch and the gate (no PRs)**
- **Epic:** #193
- **Depends on:** F7, 193-2
- **What to build:**
  - `Crew.auto` (`crew.ts`).
  - `ops auto <KEY> on|off --because`, with a decision-log line through `addDecision`.
  - `autoGate` wraps every `ping` handed to `loop-cli`, `loop-beat`, `plan-cli` and `plan-beat` in `ops.ts`. Held pings go to the Workshop's "Going with defaults" list.
  - The stall ping (`stallDue`), and the Auto tag on the map card.
  - `POST /api/auto/<KEY>`. MC issues are refused (Q6).
- **Files:** `src/lib/crew.ts`, `src/cli/ops.ts`, `src/lib/plan-beat.ts`, new `v2/src/app/api/auto/[key]/route.ts`, `workshop.tsx`, `flow-map.tsx`, tests.
- **Acceptance criteria:**
  - Test: with auto on, a proposed plan stays proposed through 10 beats.
  - Test: no `Io` built on the auto path has an `approve` or `merge` function (type-level and runtime).
  - Test: a `--must-ask` question still pings.
  - `ops decisions <KEY>` shows "Auto mode on ENTAPPS-117 → on (Lannon)".
  - Std + Shots
- **Do not touch:** `plan-cli.approve`, `SEAT_DENY`.
- **Size:** L
- **Risk:** **auto mode overstepping.** Covered by the three refusals above.

**193-13 · Auto mode opens a step's PR (only after Lannon says yes to Q8)**
- **Epic:** #193
- **Depends on:** 193-12
- **What to build:**
  - The plan beat runs `ops agent merge <SUB> --by task-lead --because <autoWords>` for each step that is approved, has its checks passed, has no PR, and whose `prBaseRefusal` is null.
  - It never merges.
- **Files:** `src/lib/plan-beat.ts`, `src/cli/ops.ts`, tests.
- **Acceptance criteria:**
  - Test: a stale review (`staleReview`) refuses it.
  - Test: an MC issue never opens one.
  - Test: the beat's `Io` has no `gh pr merge`.
  - Std
- **Size:** S
- **Risk:** this changes the rule that the PR opens on his word (§4, item 6).

**193-14 · Ink on the Workshop**
- **Epic:** #193
- **Depends on:** 190-8, F7
- **What to build:** `data-ink` on nodes (`node:<id>`), steps, timeline rows (`row:<id>`) and the header, with `<Inked view="plan/<KEY>">` (the same file as 190-9).
- **Files:** `workshop*.tsx`.
- **Acceptance criteria:** a stroke on S2 at 1920 is on S2 in the middle panel. Std + Shots.
- **Size:** S
- **Risk:** low.

### #195 · The PM's Workshop
**195-1 · Design note and wireframes (no code)**
- **Epic:** #195
- **Depends on:** none
- **What to build:** `docs/pm-workshop.md` and `docs/pm-workshop-wireframes.html`, covering:
  - the roadmap file beside a ticket's plan;
  - the date rule (F9's ticket pool);
  - the Jira write and its fallback (`service.setPlan`: Target start and end, Due date, else the Planned line);
  - how a change is drawn;
  - how done tickets are kept;
  - what "add a ticket" and "drop a ticket" mean (§4, item 15);
  - the order of pieces;
  - and its relation to F7 and F8.
- **Files:** the two new docs.
- **Acceptance criteria:** Lannon has reviewed it in the PR before 195-2 starts.
- **Size:** M
- **Risk:** none.

**195-2 · Roadmap rules, pure**
- **Epic:** #195
- **Depends on:** 195-1, F9
- **What to build:**
  - New `src/lib/roadmap.ts`: `Roadmap { epic, revision, status, rows: { key, after: string[], start, end, why }[], changes, approved, written: {revision, at, keys} | null }`.
  - `checkRoadmap`: cycles (reusing `findCycle` from `plan.ts`), a ticket placed twice, a ticket that isn't the epic's, and dates outside the epic window (a warning).
  - `estimateDates` from F9.
  - An in-progress ticket's start is locked.
  - `toVerifyRoadmap`.
- **Files:** new `src/lib/roadmap.ts`, `src/lib/__tests__/roadmap.test.ts`.
- **Acceptance criteria:**
  - Test: a cycle is refused.
  - Test: a key placed twice is refused.
  - Test: an in-progress row with a moved start is refused with the reason.
  - Std
- **Size:** M
- **Risk:** low (pure).

**195-3 · `ops roadmap propose`, `show` and `change`**
- **Epic:** #195
- **Depends on:** 195-2
- **What to build:**
  - The roadmap store `~/.ops/roadmaps/<EPIC>.json` plus `.r<N>.json`, on the `plan-store.ts` pattern.
  - `ops roadmap propose <EPIC> --file`, run by the PM.
  - `ops roadmap change <EPIC> "<note>" --because`: a decision-log line through `addDecision` with his words.
  - `ops roadmap show`.
  - The PM brief section in `agents/project-manager.md`.
  - **Nothing is written to Jira here.**
- **Files:** new `src/lib/roadmap-store.ts`, `src/lib/roadmap-cli.ts`. Changed `src/cli/ops.ts`, `agents/project-manager.md`, tests.
- **Acceptance criteria:**
  - `ops roadmap propose` with a cycle exits non-zero with D-ACYCLIC.
  - A change saves r+1 and `ops decisions <EPIC>` shows his words.
  - The Jira write function is never called (spy test).
  - Std
- **Size:** M
- **Risk:** low.

**195-4 · Approve writes the target dates to Jira, once**
- **Epic:** #195
- **Depends on:** 195-3
- **What to build:**
  - `ops roadmap approve <EPIC> --revision n --because`: Lannon only (refused with `OPS_SEAT` or `OPS_ROLE`, as `ops plan approve`).
  - For each changed row it calls `service(dept).setPlan(key, {start, end})` and records `written.keys`.
  - A partial failure keeps what was written. A second approve writes only what's missing (the `subtasksOnApprove` pattern).
  - Done tickets are skipped (`setPlan` refuses them).
  - The card shows which fields will be written (Target start and end and Due date, or the Planned line) before he presses.
- **Files:** `src/lib/roadmap-cli.ts`, `src/cli/ops.ts`, new `v2/src/app/api/roadmap/[epic]/route.ts`, tests with a fake service.
- **Acceptance criteria:**
  - Test: approve r2 calls `setPlan` once per changed row, and a repeat approve calls 0 times.
  - Test: a Jira failure on row 3 of 5 leaves rows 1–2 recorded, and the next approve writes 3–5.
  - Test: approve from a seat is refused.
  - Std
- **Do not touch:** `tracker.tsx`, kicking off tickets.
- **Size:** M
- **Risk:** **writing Jira before Approve, or twice.** Spy tests in 195-3 and 195-4.

**195-5 · The PM Workshop, read-only: the Gantt and the tree**
- **Epic:** #195
- **Depends on:** F7, F1, 195-3
- **What to build:**
  - The PM's card (`ProjectCard` and `ProjectPanel` in `flow-map.tsx`) opens the PM Workshop in the drawer. `/t/<dept>/<EPIC>` detects an epic and renders it.
  - New `v2/src/components/roadmap-gantt.tsx`: bars from `src/components/pm/timeline.ts` (`windowFor`, `barSpan`, `todayUTC`) in the Console look, dependency arrows, the today line and the epic due date.
  - The tree via `PlanGraph` (rows as steps).
  - Each row opens its ticket's Workshop.
  - `ProposalCard` (F7) gets Approve and Change.
- **Files:** new `v2/src/components/roadmap-gantt.tsx`, `v2/src/components/pm-workshop.tsx`. Changed the page route, `flow-map.tsx`.
- **Acceptance criteria:**
  - Clicking a PM card shows one Gantt row per epic ticket and the tree beside it.
  - A row click opens `/t/<dept>/<KEY>`.
  - Std + Shots
- **Do not touch:** `src/components/pm/tracker.tsx` (the LITT 1:1 port).
- **Size:** L
- **Risk:** drift from the Legal Gantt. Only the pure `timeline.ts` math is shared.

**195-6 · Done tickets stay as green leaves, plus the progress line and the PM-card strip**
- **Epic:** #195
- **Depends on:** 195-5, F8
- **What to build:**
  - Done tickets come from the board's tasks under the epic. `projectsOf` (`flow-projects.ts`) filters them out, but the roadmap read keeps them.
  - They show as green bars with their real dates, and green leaves in the tree.
  - "4 of 9 done · 2 in progress · on track for 18 Dec".
  - A roadmap strip on the PM card, and F8's marker for a roadmap waiting on him.
- **Files:** `pm-workshop.tsx`, `roadmap-gantt.tsx`, `v2/src/lib/flow.ts`, `flow-map.tsx`, tests.
- **Acceptance criteria:**
  - Test: a ticket moved to done stays in the roadmap view with a green state, and the count goes up.
  - A proposed roadmap shows the marker on the PM card. Approve clears it.
  - Std + Shots
- **Size:** M
- **Risk:** low.

**195-7 · A change drawn on the Gantt**
- **Epic:** #195
- **Depends on:** 195-6
- **What to build:** ghost bars at the previous approved revision's dates, with arrows to the new ones. A locked start shows its reason. The decision-log line with his words shows on the change.
- **Files:** `roadmap-gantt.tsx`.
- **Acceptance criteria:** after "move the deadline to 15 Jan" (a fixture change), r+1 shows old and new bars for each moved row. Std + Shots.
- **Size:** S
- **Risk:** low.

**195-8 · A Roadmap part in the PM's write-up (defer until #192 lands)**
- `data-mc-live="roadmap:<EPIC>"` through F6. **Size:** S.

---

## 3. One build order across every epic

**Already done:** #189 (PR #196), 194-1 (PR #197), 190-1 and 190-2 (PR #198), 193-1 and 193-2 (PR #202).

"∥" means it can run beside the others in its step (different files). "→" means it waits.

1. **In flight, finish first:**
   - 200-1 / F1 ∥ 199-1 ∥ 191-1 then 191-2 (split the current worktree into two PRs, rebased on #202) ∥ the #191 Builder adds 191-3 after.
   - **Hold every other `flow-map.tsx` change until 200-1 and 191-3 merge.**
2. **Docs-only, any time now:** 195-1 ∥ 192-0. Lannon reviews both, plus the open questions in the merged #190 and #193 notes.
3. **Foundations with no shared files:** F3 (ink store) ∥ 190-3 (frame blocks) ∥ F4 (parts) ∥ F9 (pool) ∥ 189-2 (agent instructions; `agents/*.md`, so serialise it against 193-7 and 192-5 later).
4. → 190-4 (after 190-3 and F3). In parallel: F10 (after 191-2) ∥ 189-1 (`docs-reader` and terminal; **must land before 190-4** or after it, never both open at once).
5. → F7 (Workshop shell; after F1 and 191-1) ∥ F5 (after 190-4; `docs-reader`) ∥ 192-2 (after F4; new file) ∥ 195-2 (after 195-1 and F9).
6. → 193-4 ∥ 193-5 (both slot into `workshop.tsx`; keep each one's change there to one line) ∥ 190-5 ∥ F6 (after F4) ∥ 192-3.
7. → F8 (`flow.ts`, `flow-map.tsx`, `gantt-tab.tsx`) ∥ 190-6 ∥ 195-3.
8. → 193-7 (**`ops.ts` and `plan-cli.ts`**) ∥ 190-7 ∥ 192-4.
   - **`src/cli/ops.ts` is the bottleneck.** 193-7, 192-5, 193-9, 193-10, 193-12, 195-3 and 195-4 all wire into it. Land them one at a time, in this order: 195-3 (step 7), then 193-7, then 192-5, then 195-4, then 193-9, then 193-10, then 193-12.
9. → 193-8 ∥ 192-5 ∥ 190-8 ∥ 195-4.
10. → 192-6 ∥ 192-7 ∥ 195-5 (after F7) ∥ 190-9 (after F7, so it inks the Workshop).
11. → 193-9 ∥ 190-10 ∥ 192-8 ∥ 195-6.
12. → 193-10 ∥ 192-9 ∥ 195-7 ∥ 190-12.
13. → 193-11 ∥ 193-12 ∥ 192-10 ∥ 193-14.
14. → 190-13 (the end-to-end size checks) ∥ 192-11 = the live-picture parts in write-ups through F6 (already wired in 192-2; this step is only the screenshot pass).
15. **Only on Lannon's word:** 193-13 (auto mode opens PRs) ∥ 190-11 (/prs ink) ∥ 189-3 ∥ 195-8 ∥ 191-4 (probably cut).

---

## 4. What's missing or contradictory, and what I'd cut or defer

1. **Two red signals on one card.**
   - #200's red dot flashes for "stuck". #193 and #195's red dot means "plan or roadmap to verify".
   - On a task lead card both can show at once, and they mean different things.
   - F8 makes "to verify" a steady corner badge with words, not a dot. Lannon should confirm.
2. **"Design note first, reviewed before code" didn't happen for #190 or #193.** Both notes merged in the same PR as their first code piece. #189 also merged as one 891-line PR, over the 600-line budget. Neither is harmful now: both piece 1s are pure and invisible. But Lannon's §13 answers in both notes should gate 190-4 and F7.
3. **#189's "no forced reloads" isn't met.** The merged chip always calls `reloadKeepingView()`, and the doc reader's place isn't kept. That's 189-1. A true no-reload swap (189-3) is fragile with Next's app router, because a new build's RSC payloads won't match old client code. I'd **defer 189-3**.
4. **The Workshop for MC issues has no route.**
   - `/t/[dept]/[key]` calls `notFound()` for `dept=mc` (no Jira source, `lifecycle()`).
   - The plan key `GH#191` can't sit in a URL path.
   - F7 adds the `gh-<n>` form.
   - Also: `crew.ts` names files with the raw key (`crew/GH#191.json`), while `plan-store.ts` sanitises it (`plans/GH_191.json`). It works on macOS but is inconsistent. Leave it, and test it.
5. **#191's in-flight work and the merged #193 piece 1 both edit `plan.ts`** (`Plan`, `PlanCrew`, `readPlan`). It must rebase. And `orchestrationOf` defaults to cap 3, which would draw three lanes for an issue that runs one Builder. F10 fixes it.
6. **Auto mode "runs to PRs ready" changes a standing rule.** Today a step's PR opens on his word (`loop-cli.merge` `requireWord`; `task-lead.md`: "`ops agent merge` opens its PR on his word"). Opening isn't merging, but it is a change, and #193 note Q8 assumes yes. I split it into 193-13 so everything else ships without it. **Get his explicit yes.**
7. **#192 "Risks and dates: from Jira"**: Jira has no risk field. Dates come from Jira (due date, `planEnd`, late days); risks come from the doc brief's `risks` and the outlook. MC issues have neither, so the part is left out.
8. **#192 "embedded live, not a screenshot"**: section frames have `connect-src 'none'` and no same-origin, so they can't fetch. "Live" has to mean filled in at serve time and re-served on change (F6 with F5), the same as `withOpenWaiting` today.
9. **#192 "his edits win" needs per-part tracking.**
   - `SectionVersion.by` is per section, and the app's Edit always writes `by: "lannon"`, even for a typo fix in another part.
   - Per-part hashes (192-4) are required. Otherwise one small edit would freeze every part against agents.
10. **#192 "the ticket page shows the same parts"**: #193 replaces the ticket page with the Workshop, so the write-up is a Workshop pane (192-9).
11. **#192's `ops doc edit` from a seat**: `by` becomes "<seat> on Lannon's word". It must count as his for the edits-win rule. That's specified in 192-5.
12. **#195 names `src/lib/pm/timeline.ts`, which doesn't exist.** The file is `src/components/pm/timeline.ts`: pure, imports types only. `tracker.tsx` is a 1,996-line 1:1 LITT port. Reuse the math, not the component, and don't edit the tracker.
13. **#195's Jira write**: `service.setPlan` also sets `duedate = end` and may rewrite the description's Planned line. So Approve can overwrite a due date a person set. 195-4 shows exactly which fields will change before he presses.
14. **#195's `/t/<dept>/<EPIC>`** shares the ticket route. It needs epic detection (in 195-5).
15. **#195 "add a ticket" or "drop ENTAPPS-301"**: the only write allowed is target dates on Approve. So "add" is a placeholder row until someone creates the ticket in Jira, and "drop" removes it from the roadmap, not from Jira. 195-1 has to say so.
16. **A data-loss bug today (F3).** Ink saves are whole-set, last writer wins. The drawer's doc and `/docs` open on the same doc delete each other's new marks. #190 makes this the normal way to work, so F3 goes before 190-4.
17. **Cut or defer:**
    - 191-4 "Plan this": replaced by 193-8 Kick off.
    - 190-11 /prs ink: until Q7 is answered.
    - 189-3: see item 3.
    - 193-13: see item 6.
    - 195's "optional design picture": not needed for a roadmap.
    - 195-8: after #192.

---

## 5. Reliability: what's most likely to go wrong, and what proves it doesn't

| Epic | Most likely to go wrong in use | Proven by |
|---|---|---|
| #189 | An Update reload loses his place in the doc or the terminal | 189-1 AC: same section after Update; terminal live again with no "ended" |
| #189 | An agent restarts the app after a merge | 189-2 AC: the rule is in all three instruction files; doctor warns |
| #190 | **Ink lost:** two views overwrite each other | F3 AC: both marks kept at rev 7; an old whole-set PUT can't remove |
| #190 | **Ink lost:** old marks misplaced or dropped by conversion; section HTML touched | 190-5 AC: within 0.5 px, version hashes unchanged; F3 hash test |
| #190 | A finger draws instead of scrolling | 190-7 AC: a touch gesture scrolls and adds 0 marks |
| #191 | **A plan runs without approval** (an issue's Builder starts on a proposed plan) | 191-2 AC: no `serial` through 10 beats on a proposed `GH#` plan |
| #191 | Small issues change behaviour | 191-1 AC: `--dry` snapshot equal to before |
| #192 | **His words overwritten** by an agent update | 192-4 AC: 20 random agent updates leave his part's bytes unchanged |
| #192 | A seat edits without his word | 192-5 AC: refused without `--because` |
| #193 | **Auto mode oversteps** (approves, merges, answers a must-ask) | 193-12 AC: proposed stays proposed through 10 beats; no approve or merge in any auto `Io`; must-ask still pings |
| #193 | An edit or check creates a cycle, or approves itself | 193-9 AC: refused with D-ACYCLIC, file unchanged; edit stays `proposed` |
| #194 | An open window closed for idle again | #197's `open-window-idle.test.ts`; 194-1's live check |
| #195 | **Jira written before Approve, or twice** | 195-3 spy (0 calls); 195-4 AC: once per row, a repeat writes 0, a partial failure resumes |
| #199 | A restart loop, or the wrong window restarted | 199-1 AC: once an hour per seat; targets the seat's own `mc-*` session |
| #200 | Cards jumping or flashing for everyone | F1 AC: a fixed slot; no animation under reduced motion |

### Critical files for implementation
- /Users/lannon.khau/repos/ops-journal-v2/src/lib/plan.ts (and plan-cli.ts, plan-agents.ts)
- /Users/lannon.khau/repos/ops-journal-v2/src/cli/ops.ts
- /Users/lannon.khau/repos/ops-journal-v2/v2/src/components/docs-reader.tsx (and doc-ink-layer.tsx)
- /Users/lannon.khau/repos/ops-journal-v2/src/lib/docs.ts
- /Users/lannon.khau/repos/ops-journal-v2/v2/src/components/flow-map.tsx (and v2/src/lib/flow.ts)

The two design notes these follow: `/Users/lannon.khau/repos/ops-journal-v2/docs/ink-at-every-size.md` and `/Users/lannon.khau/repos/ops-journal-v2/docs/ticket-workshop.md`.
