# The blueprint stays current (gh#261, 257-4)

The blueprint (`docs/blueprint/`, #258) is how the Director hands each PM its part of the app and
how Lannon learns the app as it grows. It only does that job while it matches the code. This note
says how it stays matched: an epic's plan or roadmap **proposes** its blueprint change, and on
merge the Director **folds** it in as a new version with its history. The weekly report says what
changed, and the Director's card on the map links to the blueprint.

This is the design note the build rules ask for, read against `main` at 500a95d, 29 Nov 2026.
Approved 29 Nov with Q1 (a) and Q2 (a), to be built in the three pieces of §4.

---

## 1. Where we start from

| Today | Where |
|---|---|
| Blueprint v1: 15 parts, 57 links, 4 machines, 7 epics, hot files; every file under `src/lib`, `src/cli`, `v2/src` in one part | `docs/blueprint/blueprint.{json,md,html}` |
| The scripts that read the code and wrote those three files ran outside the repo (#258 was docs only), so nothing in the repo can redo it | none |
| A plan already carries a design picture of the parts **it** touches (`parts`, `links`, `machines`) | `src/lib/plan.ts` `Design` |
| A roadmap orders an epic's tickets; it has no design | `src/lib/roadmap.ts` |
| The hot-file board names three files by hand, "until the blueprint names them" | `src/lib/hot-files.ts` |
| The only weekly report is the ENTAPPS Teams card; it has no Mission Control row | `src/lib/digest.ts` `ROWS` |

**It has already drifted.** In the day since v1 was read (054b3ce → 500a95d, 34 commits), main
gained **41 source files and 28 tests that are in no part**, and `v2/src/components/doc-ink-layer.tsx`
is gone (renamed `ink-layer.tsx` by #216). Among the new files: `workshop.tsx`, `roadmap.ts`,
`hot-files.ts`, `framework.ts`, `plan-issue.ts`, `mc-epics.ts`. So "stays current" is mostly
**files landing in parts**, and only sometimes a new part or link. A history line alone wouldn't fix it.

## 2. The pieces

### 2.1 The blueprint as code

The v1 scripts move into the repo, so a version can be redone from the code at any commit:

| File | What |
|---|---|
| `src/lib/blueprint.ts` | Pure and client-safe: the types (`Blueprint`, `Version`, `Change`), `checkBlueprint` (every file in exactly one part, every link's parts exist, the `design` passes `checkPlan`'s shape rules), `checkChange`, `foldChanges`, `suggestPart` |
| `src/lib/blueprint-read.ts` | Server: the facts (`git ls-tree` at a commit, line counts, the import graph, each open epic's sub-issues from gh, November-style commit counts, hot files) |
| `src/lib/blueprint-render.ts` | `blueprint.md` and `blueprint.html` from `blueprint.json`: v1's page, unchanged in look, plus a History section (§2.4) |
| `ops blueprint check` | Says what doesn't match the code: files in no part, parts naming files that are gone, links whose part or `via` file is gone, machine states their source no longer names. `"ok": true` when it all holds; otherwise it exits 1 and names each one |
| `ops blueprint fold` | §2.3 |
| `ops blueprint show [--since vN]` | What each version added, for a brief or the weekly line |

What is **written by hand** stays in `blueprint.json`, and only changes through a fold: the parts
(label, kind, what, rules, owns), each file's part, the links with their why, the machines, and
each part's place on the map. **Everything else is derived** on every render: line counts, tests
per part (by name, then by imports, as v1 did), smaller import pairs, epics and sub-issues, hot files.
A sub-issue a version already mapped keeps its mapping; a new one is read from its body (paths, and
bare file names only one file on main has); one whose body names no file is mapped by hand and says so.
Hot files are the files many epics share: three or more sub-issues of the open epics, or two or more
of those epics, with the ones still open first.

### 2.2 A plan or roadmap proposes its change

A plan (`ops plan propose`) and a roadmap (`ops roadmap propose`) both get one optional field:

```jsonc
"blueprint": {
  "why": "The Workshop is a page of its own, per ticket and per epic",
  "parts": [ { "id": "workshop", "label": "Workshops", "kind": "ui", "layer": "screens",
               "what": "…", "rules": ["…"], "owns": [] } ],          // new parts, rare
  "files": { "v2/src/components/workshop.tsx": "workshop",           // where each new file goes
             "src/lib/kickoff-read.ts": "plans" },
  "links": { "add":  [ { "from": "workshop", "to": "plans", "label": "draws", "why": "…", "via": ["v2/src/components/workshop.tsx"] } ],
             "drop": [ { "from": "ticket", "to": "plans" } ] },
  "moves": { "v2/src/lib/timeline.ts": "plans" }                      // an existing file changing part, rare
}
```

- **Checked when the plan or roadmap is proposed**, by the same check that refuses a cycle (new
  rule ids `B-*`): a new part id that already exists, a file sent to a part that doesn't, a link
  naming an unknown part. Files that don't exist yet are fine: the plan is about to make them.
- **Shown on the plan card and in the Workshop** as one line ("Blueprint: +1 part, 6 files, +2
  links"), opening to the list. Lannon approves it with the plan; nothing about approval changes.
- **The Planner and the PM are asked for it** in `agents/task-lead.md` and `agents/project-manager.md`:
  any plan that adds a file under the three folders says where it goes.

### 2.3 On merge, the Director folds it in

`ops blueprint fold` (run by the Director; the beat tells it when; §3 Q1 is how it reaches main):

1. Reads `blueprint.json` as main has it, and every PR merged into main since the last version's commit.
2. For each merged PR, in merge order: finds its issue (branch `issue/<N>-…`, or `gh#N` in the
   title), and that issue's plan or its epic's roadmap. Applies its `blueprint` change.
3. Checks against main's files at the target commit. A file still in no part gets a **suggestion**:
   the part most of its imports and importers sit in (`suggestPart`). The fold **refuses** until
   each suggestion is confirmed (`--assign <file>=<part>`) or changed. It never guesses silently.
   Files that are gone leave their part, and the history says so.
4. Writes version N+1: `blueprint.json`, `.md` and `.html`, with a history entry:
   `{ version, at, commit, by: ["gh#243", "gh#248"], prs: [303, 304], what: "<one line>", added: { parts, files, links }, removed: { files, links } }`.
   The `what` line is written from the change itself (its `why`, and counts), not by the model.

**The beat's part.** On each beat, when main has moved since the last version, the Director's inbox
gets one line: "Blueprint: 3 PRs merged since v2 (#303, #304, #306): 9 files to place, 1 new part
proposed". It doesn't repeat until main moves again.

### 2.4 The history shows in the HTML

`blueprint.html` gets a **History** section, and the rail gets a version list. Each version shows
its date, the epics and PRs it folded, and what it added and removed. On the map, **"Since vN"**
outlines the parts that version changed, in the dashed "new" style of #272. `blueprint.md`
gets the same list.

### 2.5 The weekly line

`ops blueprint show --since <last week>` gives one line: "Architecture: v3 → v5. Added the
Workshops part (#208); 14 files placed; the Workshop now draws plans." It goes where §3 Q2 decides.

### 2.6 The Director's card links to it

- The app serves the blueprint at **`/blueprint`**: the HTML as the running release's repo has it, local-only like the terminal's routes.
- The Mission Control director's card on the map shows **"Blueprint v<N>"**, which opens it in a new tab.
- `hot-files.ts` reads its files from the blueprint's hot files, falling back to today's three when the file can't be read. This is the hand-off its own comment waits for.

## 3. Decisions (settled 29 Nov: both (a))

**Q1. How does a fold reach main?** Folding writes three files in the repo, and nothing is
committed without your word.
- **(a) Recommended.** The Director folds after merges, in its own worktree on `blueprint/v<N>`.
  Then it asks you in Needs you: "Blueprint v3 ready: what #243 and #248 added. Open the PR?" On
  your yes it commits and opens the PR, and you merge it as any other. There's one writer, so no
  two PRs ever fight over `blueprint.json`.
- (b) Each issue's own PR carries its fold: the Builder runs `ops blueprint fold` before opening
  the PR, so the architecture change is reviewed in the same diff. There are no extra PRs, but
  `blueprint.json` becomes a hot file, and every PR open at once conflicts on it.

**Q2. Where does the weekly "what changed in the architecture" line go?**
- **(a) Recommended.** It goes on Mission Control's draft page that `ops digest week` already
  files in the `mc` doc, under the card. The card that goes to ENTAPPS leadership stays as it is.
- (b) It's a new "Mission Control" row on the Teams card itself.

## 4. Build in pieces

Each piece is one PR of 600 lines or fewer of code, with tests. Regenerated files under
`docs/blueprint/` aren't counted.

| Piece | What | Criteria |
|---|---|---|
| **1** | `blueprint.ts`, `blueprint-read.ts`, `blueprint-render.ts`, and `ops blueprint check\|show\|render`. They render v1 again from its JSON (same parts, links and page), then fold the drift as **v2** with `--assign`: the 69 files placed and the renamed `ink-layer.tsx` | `ops blueprint render` redoes v1 from v1's JSON with no change in parts, files or links. `ops blueprint check` exits 0 on v2 at its commit, and nonzero, naming the file, on a fixture with one file in no part |
| **2** | The `blueprint` field on plans and roadmaps (the check rules, the plan card's line), `ops blueprint fold`, and the beat's line to the Director | A test repo with a merged PR whose plan adds a part and 2 files: the fold writes v(N+1) naming the issue and PR, with the part and files under `added`. A fold with an unplaced file refuses, giving the suggested part |
| **3** | History in the HTML and md, "Since vN" on the map, `/blueprint`, the Director's card link, `hot-files.ts` reading the blueprint, and the weekly line where Q2 says | The HTML's History shows v2 with what it added (screenshots at 1512 and 1920, light and dark). The card's link opens `/blueprint`. `ops digest week --dry` carries the architecture line |

Then, once #272 lands, `blueprint-render.ts` takes #272's `bp-*` styles instead of its own block.

## 5. Do not touch

- How plans and roadmaps are approved, and what Approve writes to Jira.
- The live app on :3010: never restarted. `/blueprint` reaches Lannon through an app update on his word.
- The Teams card's rows, unless Q2 says (b).
