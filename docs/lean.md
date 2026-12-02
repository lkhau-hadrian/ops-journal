# Lean Mission Control: the gate audit (gh#509)

Lannon, 1 Dec 11:25 AM PT: "we just want to see a lean way to get things across while still being able to
see and measure the work that's what this is all for- but we cant have that eat at our ability to actually
do the work".

This page lists every gate that can stop a ticket's code from moving, and proposes keep or cut for each.
**Lannon decides.** Nothing here has been cut yet: each "cut" is a proposal, and a gate goes only on his word.
The lean set the issue names is one task lead, Builders and a Reviewer, CodeRabbit, and the PM merging.
Everything else has to earn its place.

## What changed with this issue

- **The machinery never blocks the work (AC-1).** A Builder whose `ops agent done` (or any `ops agent`
  command) is refused now hears how to go on: `ops agent push <SUB-TASK>` pushes its branch and opens its PR.
  The command reads only the worktree: no crew, plan, seat, desk or hold has to line up. The next heartbeat
  adopts the PR (gh#446) with no hand action. The push runs inside ops, the way Mission Control's own pushes
  do, so TE-19 holds: the seat's window still never runs `git push` or `gh pr create` itself. Only Lannon's
  park stops it.
- **The overhead is measured (AC-2).** Each task lead's card on the map and each ticket in `ops chain pm`
  show `building n% · waiting on MC m% · waiting on people k%`. See "How the overhead is read" below.
- **MC stops are totalled (AC-3).** `ops chain director mc` gives the week's minutes stopped, in all and
  per root (gh#461). A refused command counts until its item next moved.

## The gates

| # | Gate | What it holds | Where | Why it exists | Proposal |
|---|------|---------------|-------|---------------|----------|
| 1 | **Park** | A planned ticket starts no step, the beat pushes nothing and opens no PR, and `ops agent push` refuses. | gh#436, `plan.parked` | Lannon's word: "hold this". | **Keep.** It's his call, and the overhead counts it as waiting on people. |
| 2 | **Plan approval** | Nothing on a planned ticket is built until he approves the plan. | gh#174, `handGate` | He sees the plan before code. | **Keep.** It's the one decision that sets scope, and the overhead counts the wait as waiting on people. |
| 3 | **Roadmap approval** | A master plan takes its phases only from an approved roadmap. | gh#460, `masterScope` | Phases match his order. | **Keep.** It's once per epic. |
| 4 | **Floor, one ticket at a time** | A project's next ticket starts only when the one before merges, unless their north-star parts are disjoint. | gh#397, `floor.ts`, `hot-parts.ts` | Two tickets once built on the same parts. | **Cut to advice.** Show the clash on the floor and let the PM start it anyway. Hot files (6) already stop the real collision. |
| 5 | **North-star holds** | A step waits while a north-star part it builds on is held. | `northHeld`, `plan-run.ts` | Parts kept consistent across plans. | **Cut.** It overlaps with 4 and 6, and CodeRabbit and the PM's review catch drift after the fact. |
| 6 | **Hot files** | A step waits while another plan's open step holds a file both change. | gh#259, `hot-files.ts` | Two PRs on the same file conflict. | **Keep.** It prevents real merge conflicts and lifts itself on merge. |
| 7 | **Rebase board** | A conflicting rebase holds its files until it's pushed. | gh#415, `rebase-board.ts` | Two Builders resolving one file at once. | **Keep.** It's narrow and self-lifting. |
| 8 | **Claims** | A second claim of a migration number, part or file is refused. | gh#400, `claims.ts` | Two migrations once took the same number. | **Keep for migration numbers only.** Cut part and file claims: 6 covers files. |
| 9 | **Reviewer desk** | Only one Reviewer window per plan; other steps wait in line for review. | gh#174, `plan-desk.ts` | Windows and tokens. | **Cut to one Reviewer per step in review, up to the Builder cap.** The queue is waiting on MC by design. |
| 10 | **Focus** | Only the focused steps start; the rest wait in ready. | gh#508, `plan.focus` | "B first", 1 Dec. | **Keep.** It's his word, it's temporary, and running steps finish. |
| 11 | **PR holds (stack and `--until`)** | A stacked step's PR waits for what it's built on to merge; `ops plan hold … --until` waits on another PR. | `plan-stack.ts`, gh#505 `pr-wait.ts` | A PR against main mustn't carry unmerged work. | **Keep the stack hold** (it's correctness). **Keep `--until`** only as an explicit PM call. |
| 12 | **PR on Lannon's word** | On a repo where the PM doesn't merge, an approved item's PR opens only when the task lead runs `ops agent merge` on his word. | gh#425 (`autoPr` off) | He wanted to see each PR before it opened. | **Cut.** A PR open isn't a merge. Open it on approval everywhere and keep the merge his or the PM's. |
| 13 | **Seat denies (TE-19)** | Builder and Reviewer windows can't run `git push`, `gh pr create/merge/review/edit` or `gh label`. | gh#113, `SEAT_DENY` | Executors don't approve or merge their own work. | **Keep.** `ops agent push` (above) is the way through when MC is stuck, so the deny no longer blocks the work. |
| 14 | **Context ready** | Due steps wait until the ticket's context is written. | gh#291, `contextReady` | Briefs without context went wrong. | **Keep, with a 30-minute limit**, after which the step starts on the Jira text alone. |
| 15 | **Jump pause** | No new step starts while a jumped ticket is open. | gh#422 | A jump means "this first". | **Keep.** It's his word, and what's open carries on. |
| 16 | **Hand-in (`ops agent done`) as the only way to review** | The Reviewer, the approval and the auto-opened PR all follow a successful done. | `loop-cli.ts` `done` | One path, logged. | **Keep as the normal path, with `ops agent push` as the fallback** (this issue). An adopted PR is reviewed by CodeRabbit and the PM. |
| 17 | **Builder cap** | Up to 3 agents per ticket (old path), or a plan's cap of steps at once. | `MAX_WORKERS`, `capOf` | Windows, tokens and attention. | **Keep.** It's a cost limit, not a correctness gate. |
| 18 | **Name check** | A PR whose new top-level names main already has (Go) doesn't open. | gh#415, `name-clash.ts` | #210 broke main's build. | **Keep.** It's cheap, it says exactly what to rename, and CI would fail anyway. |

The fastest relief is in 4, 5, 9 and 12. Each holds work that is ready to move behind something that isn't
a decision. With those four cut, the per-ticket path becomes: Builder builds → done (or push) → Reviewer →
PR → CodeRabbit → the PM merges.

## How the overhead is read

`src/lib/lean.ts`, pure, tested in `src/lib/__tests__/lean.test.ts`. For every item that started (on the
ticket's own loop, its plan's steps, and its sub-tasks on the epic's master plan):

- **Its life** runs from `started` to its merge on GitHub (or its close), else to now.
- **Building** is the default: the Builder at work, the Reviewer reviewing, fixes after a send-back.
- **Waiting on people** starts at a question for Lannon, his word or park, the Reviewer's approval, or a PR
  opened or adopted. It covers the PR waiting on CodeRabbit and the PM's merge. It ends when he answers or
  GitHub sends the PR back.
- **Waiting on MC** starts at a seat not running, a window closed, a wake that failed, a PR MC couldn't
  open, or a floor or stack hold.
- **Every MC stop on record** (gh#461 defects: permission dialogs, menus, not-running wakes, refused ops
  commands) is MC time over whatever the log said. A refusal is held until its item next moved on the log.

Shares are of item time, so two steps building side by side count twice. The limit for now: time before
a ticket's first item starts (the plan waiting for approval, a floor wait before step 1) isn't item time
and isn't counted.
