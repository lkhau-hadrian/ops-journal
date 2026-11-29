# One reporting framework (gh#192)

Lannon reads running docs, "Report on…" pages, completion reports, ticket pages and the weekly
card, and each is laid out its own way. The same questions come first every time: where does it
stand, what needs me, what's the plan, what changed. This note designs **one shape for every
write-up**: eight parts, always in the same order, the same HTML wherever it shows. Each ticket,
project and department gets **one living write-up** that is updated in place, never added to.
His edits win over the agents'.

This is the design note the issue asks for (192-0). It settles items 3, 4 and 13 of §4 in the
28 Nov build plan, names the gaps it found in the sub-tasks (§9), and ends with open questions,
each with a default (§12). There is no code. Read against `main` at **2b62127**, 28 Nov 2026.

---

## 1. Where we start from

| Today | File |
|---|---|
| A running doc has five fixed chapters: `stand`, `decisions`, `changes`, `notes`, `open`. No command can rename, reorder or remove one. | `src/lib/docs-types.ts:8` |
| A section is `log` (added once, never changed by an agent) or `living` (updated in place, a version per update). Every version is kept as `s/<sid>/v<n>.html`; restoring adds a new version. | `docs-types.ts:20`, `src/lib/docs.ts:135` |
| `appendSection(..., living: true)` finds the living section to update **by title** in its chapter. Report titles carry dates, so every run makes a new section. | `docs.ts:208` |
| "Report on…" `addReport` calls `addSection` for each target doc: a new dated log section in Meetings and notes every run. | `src/lib/report-on.ts:283` |
| Chapter 1 has its own page, the summary (`where-things-stand`): the owner's standing, what's waiting, the board. Mission Control rewrites it; its own refresh on top of its own refresh rewrites the same version. | `docs.ts:324`, `src/lib/doc-kit.ts:281` |
| Lannon's in-app Edit and Restore are `editSection` and `restoreVersion`, by `lannon`. | `docs.ts:257`, `:271` |
| A section's page is served into a sandboxed iframe with scripts but no same-origin, under `FRAME_CSP` (`connect-src 'none'`). A helper is added at serve time, never stored. | `v2/src/lib/doc-frame.ts`, `v2/src/app/api/docs/[dept]/[doc]/s/[sid]/route.ts` |
| F2 has merged (#203): the frame reports its blocks. An element with `data-ink="<k>"` keys its block, and its subtree, from `<k>`. **`data-part` is not read** by the block finder. | `src/lib/ink-blocks.ts:40–56` |
| A plan's revisions are kept as `~/.ops/plans/<KEY>.r<N>.json` beside the current one. | `src/lib/plan-store.ts:13–36` |
| The page kit: `kitPage`, `chip`, `esc`, and the five chapters' block vocabulary. | `src/lib/doc-kit.ts:141–347` |

**The rule for the whole design: facts are read, words are written, and nothing he wrote is
overwritten.** Mission Control fills the facts parts from git, gh, Jira and the decision log.
The words parts come only from what a person or an agent wrote, and nothing in the framework
calls a model. When an agent's new text meets a part he wrote, it becomes a suggestion beside
his text, never a replacement.

---

## 2. The eight parts

### 2.1 The parts

`PARTS` in `src/lib/framework.ts` (192-1) is the one constant. Its order is the order on every
page.

| # | id | Title on the page | Kind | What's in it | Read from (192-2) |
|---|---|---|---|---|---|
| 1 | `stands` | Where it stands | words | One word in a chip and one line. The word is an outlook: on track, at risk, blocked (and done, Q9). | A ticket: the task lead's `--part stands`. A project or department: the doc's `standing`. |
| 2 | `needs` | Needs you | facts | What's waiting on Lannon, less what he marked Done (#163), plus pings for the key. | `openWaiting`, `cleared`, `pings.ts` |
| 3 | `plan` | The plan of action | facts | The step graph (a live picture, §5) and one line of where the plan is. For a project, this part **is** the roadmap (§2.3). | `readPlanFile`, `summarizePlan`; the roadmap from 195-2 |
| 4 | `design` | The system design | facts | The design picture (live, §5): the parts, how they connect, how a thing moves. | `readPlanFile`, `layoutDesign` |
| 5 | `changes` | What changed | facts | PRs and commits, open and merged, each with its link. | `openPrsOf`/`readPrs`, the ticket's `changelog` |
| 6 | `decisions` | Decisions | facts | Each decision: what, who, when, its ticket. | `readDecisions` (#171) |
| 7 | `risks` | Risks and dates | words, with a facts line | The agent's risk lines, under one facts line of dates: planned end, days late. | Risks: the agent's `--part risks`. Dates: the board (`planEnd`, `lateDays`). |
| 8 | `score` | Scoreboard | facts | The plan's score, else the ticket's #81 numbers. | `planScore`, else `scoreOf` |

### 2.2 The HTML contract

A write-up is an ordinary kit page (`kitPage`). Its body is the parts, one `<section>` each:

```html
<section data-part="stands" data-ink="part:stands">
  <h2>Where it stands</h2>
  <p class="stands"><span class="chip c-ok">On track</span> Two of three PRs merged; the last is in review.</p>
</section>
<section data-part="plan" data-ink="part:plan">
  <h2>The plan of action</h2>
  <div data-mc-live="plan:ENTAPPS-310" data-rev="3"></div>
  <p>4 of 6 steps approved. S5 waits on S3.</p>
</section>
<section data-part="changes" data-ink="part:changes">
  <h2>What changed</h2>
  <ul><li data-ink="pr:litt#412">…</li></ul>
</section>
```

1. **One `<section>` per part**, as a child of the page's body column. Parts are never nested.
   A part id appears at most once.
2. **Two attributes, always.** `data-part="<id>"` is what `partsOf` and `withPart` read.
   `data-ink="part:<id>"` is what ink keys on: the merged block finder honours `data-ink` and
   not `data-part`, so this is what keeps an agent rewriting one part from re-keying the ink on
   another part.
3. **The first child is an `<h2>`** holding the part's title from `PARTS`.
4. **Order is `PARTS` order.** A part with nothing in it is **left out**, never an empty
   section with "None" under it.
5. **A facts item carries its own stable key**, so ink on it follows it across refreshes:
   `pr:<repo>#<n>`, `dec:<ts>`, `step:S<n>`. Words items (a risk line) rely on F2's
   fingerprints, as any paragraph does.
6. **A live picture is a placeholder**, `<div data-mc-live="plan:<KEY>" data-rev="<r>">` or
   `design:<KEY>`, empty in the stored HTML (§5).
7. **An unknown `data-part` id is left alone.** `partsOf` and `withPart` skip it and keep it
   byte for byte, so a later part can be added without breaking old pages.
8. **Everything outside the parts** (the kit's title, eyebrow, lede and facts) belongs to the
   page, not to any part. §4.4 says why his edits there are kept.

### 2.3 Which parts each subject has

The shape is the same for every subject. What differs is which parts have anything in them, and
an empty part is left out (§2.2, rule 4).

| Part | Ticket | Project (epic) | Department |
|---|---|---|---|
| stands | the task lead's words | the doc's standing | the doc's standing |
| needs | waiting items that name the key, and its pings | the project doc's open waiting | the department doc's open waiting |
| plan | its plan, when it has one | **the roadmap** (195-2), when one is approved; left out before that (Q8) | left out |
| design | its plan's design, when it has one | left out (#195's design picture is deferred, plan §4 item 15) | left out |
| changes | its PRs and changelog | its tickets' PRs since the last triage | its projects' PRs since the last triage |
| decisions | its own | its own and its tickets', newest 10 | left out (each project carries its own) |
| risks | the task lead's words, with the ticket's dates | the PM's words, with the epic's dates | the director's words |
| score | the plan's score, else `scoreOf` | left out until #195's numbers | left out |

**§4 item 4 settled:** a project still has eight parts. Part 3, "The plan of action", **is** the
roadmap. There is no ninth "Roadmap" part.

---

## 3. Facts and words

| | Facts parts | Words parts |
|---|---|---|
| Which | needs, plan, design, changes, decisions, score; the dates line in risks | stands; the risk lines in risks |
| Who writes them | Mission Control, reading git, gh, Jira, the plan file and the decision log (192-2) | a person or an agent: the task lead, the PM, the director, or Lannon |
| When they change | each time a write-up is written (Q2) | only when someone writes them |
| A model? | never | never called by the framework. An agent writes its own words before it calls `ops writeup`. "Report on…" keeps its checked model lines (192-8), and those go in `stands`. |
| When the source can't answer | the part is left out and the reason logged; nothing is invented (192-2's Jira-down rule) | the part keeps what was last written |

The words parts are the two places where a judgement is made: how it's going, and what could go
wrong. Everything else is a fact someone could check, so it is read, not written.

---

## 4. Who owns a part

### 4.1 Owners

Each version records, per part, a hash of its text and who wrote it
(`SectionVersion.parts?: Record<PartId, { hash; by }>`, 192-5). `by` is one of:

| Owner | Written by |
|---|---|
| `lannon` | his in-app Edit, Restore, or Accept on a suggestion he keeps as his (Q1) |
| `lannon-word` | a seat, on his word in its terminal: `ops doc edit … --because "<his words>"` (192-7) |
| `<seat>` | an agent: `director:legal`, `pm:ENTAPPS-292`, a task lead |
| `facts` | Mission Control's read of the facts |

### 4.2 The rule

> **A part last written by `lannon` or `lannon-word` is his. No agent and no facts refresh ever
> replaces it. Their new text goes beside it as a suggestion.**

- Any other part is replaced by the newest writer. One agent may replace another agent's words,
  and a facts refresh replaces facts (Q7).
- **Facts parts follow the same rule.** If he edits "What changed", later refreshes of it become
  suggestions. **§4 item 13 is confirmed**, with two limits so it isn't "suggestions forever":
  - **One suggestion per part**, replaced and never stacked (192-5).
  - **Accept hands the part back.** Accepting a suggestion puts its text in, and the part's
    owner goes back to whoever wrote the suggestion. The next refresh then updates it as normal
    (Q1). **Dismiss** keeps his text and clears the suggestion, and the same text isn't
    suggested again (§4.3).
- **What counts as his edit:** a part whose **visible text** changed (whitespace collapsed,
  live placeholders emptied). In-app Edit sends back the whole page as the browser serializes it,
  so attribute quotes and entities can change in every part. Markup-only differences don't count,
  or one edit would claim all eight parts (§9, G6).
- Restore is a new version by `lannon` (192-5 leaves restore as it is), so a restored part is his.

### 4.3 Suggestions

`Section.suggested?: { part, html, hash, at, by }[]`: at most one entry per part.

- A new suggestion for a part replaces the one there.
- No suggestion is made when the new text equals his current text.
- Dismiss records the hash (`Section.dismissed?: Record<PartId, hash>`). The same text is not
  suggested again; different text is.
- The reader's section band shows "Suggested update" for each part, with Accept and Dismiss
  (192-5).

### 4.4 How an update is applied

An update is **a set of `withPart` changes on the newest version, never a fresh render**:

1. Read the newest version, and its `parts` owners.
2. For each part the writer gives (and each facts part, re-read): if the part is his, make a
   suggestion. Otherwise replace its inside with `withPart`, insert it at its `PARTS` place if it
   wasn't there, or remove it if it is now empty.
3. A words part the writer doesn't give is left as it is. An agent calling
   `ops writeup ENTAPPS-310` with only `--part risks` doesn't clear `stands`.
4. If the HTML is byte-identical to the newest version, **no version is written**. A refresh
   with nothing new adds nothing to the history.
5. Only the first write renders the whole page with `renderWriteup`.

That way his edits outside the parts survive: a lede he rewrote, or a paragraph he added under
the title (Q10). It also means `withPart` has to insert and remove parts, not only replace them
(§9, G1).

---

## 5. Live pictures under the frame's CSP (§4 item 3)

The epic asks for a plan's pictures to "embed live" in the doc, not as a screenshot. That can't
be done literally:

- A section's frame has `connect-src 'none'` and no same-origin. It can't fetch the plan.
- Stored section HTML never changes. That is #190's DNT-1, and the history depends on it.

**§4 item 3 settled: the picture is filled in when the page is served.**

1. **Stored:** an empty placeholder, `<div data-mc-live="plan:<KEY>" data-rev="<r>"></div>` or
   `design:<KEY>`. `data-rev` is the plan's revision when this version was written.
2. **Served:** the section route expands each placeholder into inline SVG, after reading the
   stored HTML and before the kit, the skin and the helper go on. The SVG comes from a pure
   `v2/src/lib/plan-svg.ts`, built from `plan-layout.ts` `layoutSteps` and `layoutDesign`, the same
   layout the app's `PlanGraph` uses. Each box is coloured by `stepState` and carries
   `data-ink="step:S<n>"`, so ink sticks to boxes (192-3).
3. **Kept current:** F3's doc stamp includes, for each section with a live placeholder, the
   plan's revision and its box states. When the plan moves, the stamp changes, and only that
   section's frame reloads, with no page reload.
4. **Which plan:**
   - **The newest version** shows the plan as it is now: the current revision, with live step
     states.
   - **An older version** shows the revision in its `data-rev`, read from `<KEY>.r<N>.json`, as
     outlines with no states, because step states aren't kept over time. It is labelled "Plan r3,
     as it was; step states aren't kept" (Q6).
5. **When there's no plan**, or it can't be read, the placeholder expands to one line: "No plan
   for ENTAPPS-310 yet", or the reason. It never shows an empty box.
6. **Saving never stores the picture.** In-app Edit sends back the page as shown, with the SVG
   in it. Every write path (`editSection`, `upsertWriteup`, `ops doc edit`) first empties every
   `[data-mc-live]` back to its placeholder. Without that, his first edit would bake a frozen SVG
   into the stored HTML (§9, G2). This happens in the store, so `withHelper` and `FRAME_CSP`
   stay untouched, as 192-3 requires.
7. **Every place a section shows uses the same expansion**, `expandLive(html, at)`: the section
   route, Save as PDF (`doc-pdf.ts`), and the Report on… preview. Otherwise the PDF and the
   preview show empty boxes (§9, G3).

---

## 6. The subject key, and where the write-up lives

### 6.1 The subject key

`Section.subject?: string` (192-4) names whom a write-up is about:

| Kind | Key | Examples |
|---|---|---|
| ticket | `ticket:<KEY>`, a Jira key in upper case or a GitHub issue as `gh#N` (F4) | `ticket:ENTAPPS-310`, `ticket:gh#223` |
| project | `project:<EPIC>`, the epic's key in upper case | `project:ENTAPPS-292` |
| department | `dept:<id>`, the department id in lower case | `dept:legal`, `dept:mc` |

The key is normalized before any lookup: upper case for keys, lower case for departments, no
spaces. A person is not a subject. "Report on" a person stays a dated log section (Q5).

### 6.2 Its home doc

Each subject has **one** write-up, in one doc:

| Subject | Home |
|---|---|
| department | the department's running doc (`legal/legal`, `mc/mc`) |
| project | the project's own doc when one runs; else the department's doc, filed under the project's sub-heading (`Section.project`) |
| ticket | its epic's project doc when one runs; else its department's doc, under its epic's sub-heading. A `gh#N` ticket goes in `mc/mc`. |

- **It stays where it began.** `upsertWriteup` looks for the subject in the department's
  running docs before working out a home. A ticket whose epic later gets its own doc keeps its
  write-up where it is (Q4).
- Other places don't copy it. A department's write-up links to its projects' write-ups with the
  existing `#doc=` links.

### 6.3 The section

- **Chapter `stand`**, kind `living`, with `subject` set. It sits first in the chapter after the
  summary.
- **Id:** `wu-<kind>-<key slug>`, such as `wu-ticket-entapps-310`, `wu-project-entapps-292`,
  `wu-dept-legal`, `wu-ticket-gh-223`. It is set from the subject, so a second section for the
  same subject can't be made by accident. Lookup is still by `subject`, as 192-4 says. If two
  exist (made by hand, or from an import), the oldest is used and a warning is logged.
- **Title:** the subject's name with no date: "ENTAPPS-310 Intake form", "My Legal Requests",
  "Legal". Dated titles are exactly why `appendSection`'s title match makes a new section each
  run, and the lookup doesn't use the title.
- **`line`** is the `stands` line, for the summary's timeline.
- **Old dated "Report on…" log sections stay as they are** (192-4, 192-8). New runs go to the
  write-up.

### 6.4 Beside the summary

A department or project doc already has its summary, which shows the standing and what's
waiting. Its write-up repeats `stands` and `needs`. **In this epic both stay**: the summary is
the doc's cover, which Mission Control rewrites. The write-up is the subject's report, which
agents and Lannon write. Folding the summary into the write-up is a later issue (Q3).

---

## 7. Thursday tags

Each Thursday triage, the write-ups are marked so last week's state is one click away (192-6):

- **When:** on the first heartbeat after Thursday 15:00 Pacific, using `ptDay` and `lastTriage`,
  next to `snapshotDocs` in `src/cli/heartbeat.ts`.
- **What:** the newest version of every **write-up** (a section with `subject`) gets the tag
  "as of Thu 26 Nov". Other living sections and the summary have their own history and aren't
  tagged.
- **Idempotent by tag.** Two beats on Thursday at 16:00 tag once. A Wednesday beat tags nothing.
- **No version is written to tag.** A tag is a label on a version that already exists.
- **An unchanged write-up** can be "as of" two Thursdays, so a version holds a list:
  `SectionVersion.tags?: string[]` instead of the issue's `tag?: string` (Q11, §9 G7).
- **A tagged version is never rewritten**, so a refresh can't change what "as of Thu 26 Nov"
  says. §4.4 rule 4 already guarantees this, because the framework only ever adds versions.
- **History** lists "v4 · as of Thu 26 Nov", and "Last Thursday" opens the newest tagged
  version. Its live pictures follow §5 point 4, as any older version's do.

---

## 8. Where it shows

One renderer and one stored section, so every surface shows the same parts in the same order by
construction:

| Surface | How | Piece |
|---|---|---|
| The running doc | the write-up section in chapter `stand` | 192-4 |
| The Workshop and the ticket page | the same section, in the same sandboxed frame and helper as the doc, so F2 and F9 ink work there | 192-9, after F6b |
| A task lead's completion report | `ops writeup <KEY> --part stands <f> --part risks <f>`, with `ops score --html` feeding `score`. It updates the write-up; it is not a separate page. | 192-9 |
| "Report on…" | renders through `renderWriteup` and upserts for the subject. The preview shows the same parts. | 192-8 |
| His word in a terminal | `ops doc show` / `ops doc edit --part <id> --because "…"` change one part as a new version; the doc beside the terminal reloads that section (F3) | 192-7 |
| Builder delivery reports (`report.ts`) | **unchanged**, deferred (plan §4 item 15) | — |

---

## 9. What this note changes in the sub-tasks

These are gaps found while writing the note. Each one is small. I'd fold each into the piece
named, not open new issues.

| | Piece | Gap | Change |
|---|---|---|---|
| G1 | 192-1 | `withPart` only replaces a part's inside. §4.4 also needs it to insert a part at its `PARTS` place and to remove one. | `withPart(html, id, inner \| null)`: `null` removes it, and a missing part is inserted in order. Test both. |
| G2 | 192-3 | In-app Edit sends back the page as shown, so the first save would store the expanded SVG. | `collapseLive(html)` in the store, run by every write path; a test that an edit round-trip stores an empty placeholder. |
| G3 | 192-3 | The PDF (`doc-pdf.ts` `shown()`) and the Report on… preview read the stored HTML, so they'd show empty boxes. | One `expandLive` used by the route, the PDF and the preview. |
| G4 | 192-3 | Older versions: which plan to draw? | `data-rev` stored at write time; older versions draw that revision without states (§5 point 4). |
| G5 | 192-4 | A fresh render on every update would drop his edits outside the parts, and would add a version even when nothing changed. | Updates are `withPart` changes on the newest version; nothing changed means no version (§4.4). The section id is set from the subject (§6.3). |
| G6 | 192-5 | The browser's serialization would make every part differ after any in-app edit. | Ownership compares a part's visible text, not its markup (§4.2). Accept hands the part back; Dismiss remembers the hash (§4.3). |
| G7 | 192-6 | `tag?: string` can't hold two Thursdays on an unchanged version. | `tags?: string[]` (§7). |
| G8 | 192-2 | For a ticket, "stands from the doc's `standing`" would give the project's standing, not the ticket's. | A ticket's `stands` is the task lead's words only (§2.3). |
| G9 | 192-8 | "Report on" a person has no subject. | It stays a dated log section in Meetings and notes (Q5). |

---

## 10. The order of pieces

From the build plan §5. `‖` means it can run beside the one before it. F2 has merged (#203).

| Wave | Piece | Depends on | What it gives |
|---|---|---|---|
| 0 | **192-0** this note | none | the rules, settled before code |
| 0 ‖ | **192-1** `framework.ts`: `PARTS`, `renderWriteup`, `partsOf`, `withPart` | F2 (merged) | the eight parts in one place, with G1 |
| 1 | **192-2** `framework-facts.ts`: `factsFor(subject)` | 192-1 | the facts parts, read the same way everywhere |
| 1 ‖ | **192-3** live pictures: `plan-svg.ts`, serve-time expansion | 192-1, F2; F3 for live reload | §5, with G2–G4 |
| 2 | **192-4** `Section.subject`, `upsertWriteup`, `ops writeup` | 192-2 | one write-up per subject (§6), with G5 |
| 2 | **192-5** owners, suggestions, Accept/Dismiss | 192-4 | his edits win (§4), with G6 |
| 2 | **192-6** Thursday tags | 192-5 (same `SectionVersion` type) | §7, with G7 |
| 3 | **192-7** `ops doc show` / `ops doc edit --because` | 192-5, F3 | edits by his word in the terminal |
| 3 ‖ | **192-8** "Report on…" fills the write-up | 192-4 | no more dated report sections |
| 3 ‖ | **192-9** completion report and ticket page | 192-4, F6b | the same parts on the ticket page and Workshop |

192-3 can merge before F3: the picture is right on every load. It only updates live, with no
reload, once F3's stamp is in.

---

## 11. Edge cases

| Case | What happens |
|---|---|
| Jira is down during an update | `risks` keeps its words, and its dates line is left out with the reason logged. Nothing is invented (192-2). |
| He deletes a write-up | Agents' updates to it are refused with one line saying he deleted it. They aren't recreated. He brings it back with the doc's existing undelete (Q12). |
| A ticket's plan is removed | `plan` and `design` are left out on the next update. Older versions still draw their `data-rev` revision while its file exists, else one line saying it's gone. |
| Two seats write the same write-up at once | `changeDoc`'s lock orders them. The second applies its parts on the first's version (§4.4), so neither loses the other's parts. |
| An agent writes HTML for a facts part | It's refused. Facts parts come from 192-2 only, and `ops writeup --part` takes the words parts (`stands`, `risks`). He can still change any part on his word (192-7). |
| An edit while a suggestion is pending | His edit is the new text, and the pending suggestion for that part stays until Accept or Dismiss. |
| Ink on a part that is removed (needs all cleared) | The marks keyed under `part:needs` have no block, so they become hollow ticks, per #190 §6.3. They're never drawn over another part. |
| A page with an unknown `data-part` | It's kept as it is (§2.2 rule 7). |

---

## 12. Open questions, each with a default

The default is what gets built unless Lannon says otherwise.

1. **Accept on a suggestion for a part he wrote:**
   - (a) **puts the text in and hands the part back to its writer, so later updates flow again**
     (recommended: he chose the agent's text, and it keeps §4 item 13 from becoming suggestions
     forever)
   - (b) puts the text in, and the part stays his

   *Default: (a).*
2. **When the facts parts refresh:**
   - (a) **each time a write-up is written: `ops writeup`, Report on…, a completion report.
     Live pictures are always current anyway (§5)** (recommended: no surprise versions, and the
     history shows real updates)
   - (b) also once a day from the heartbeat

   *Default: (a).*
3. **A department's or project's write-up beside its summary:**
   - (a) **both stay; the write-up sits first in chapter `stand`, after the summary**
     (recommended: the summary's refresh rules are wide, and folding it is its own issue)
   - (b) the summary becomes the write-up for that doc

   *Default: (a).*
4. **A ticket's home doc:**
   - (a) **its epic's project doc when one runs, else its department's doc; once made, it stays
     where it began** (recommended)
   - (b) always the department's doc

   *Default: (a).*
5. **"Report on" a person:**
   - (a) **stays a dated log section in Meetings and notes, as today** (recommended: a person
     isn't a ticket, project or department, and has no doc of their own)
   - (b) a person becomes a fourth subject kind

   *Default: (a).*
6. **An older version's live picture:**
   - (a) **the plan revision it was written against, as outlines, labelled "as it was; step
     states aren't kept"** (recommended: true to that version)
   - (b) the plan as it is now, labelled "as it is now"

   *Default: (a).*
7. **One agent replacing another agent's words:**
   - (a) **allowed: the newest writer wins, and only his parts are protected** (recommended: the
     PM updating the task lead's risks is normal)
   - (b) only the seat that wrote a part replaces it; others suggest

   *Default: (a).*
8. **A project's plan part before #195's roadmap exists:**
   - (a) **left out until 195-2 approves a roadmap. Then a facts table of the roadmap (order,
     dates, what waits on what); a live roadmap picture is later** (recommended: 192-3 only draws
     plans)
   - (b) the epic's open tickets as a stand-in

   *Default: (a).*
9. **"Done" as the stands word:**
   - (a) **yes, for a ticket or project write-up: on track, at risk, blocked, done. The doc's own
     `standing` outlooks don't change** (recommended: a completion report needs to say it's done)
   - (b) only the three outlooks

   *Default: (a).*
10. **His edits outside the eight parts (the title, the lede):**
    - (a) **kept: updates change parts on his version, never re-render the page** (§4.4)
      (recommended)
    - (b) the page head is Mission Control's, and re-rendered each time

    *Default: (a).*
11. **Thursday tags on an unchanged version:**
    - (a) **one version can carry several tags (`tags: string[]`)** (recommended: no empty
      versions written just to hold a tag)
    - (b) one tag per version, and an unchanged write-up gets a new version on Thursday

    *Default: (a).*
12. **An agent's update to a write-up he deleted:**
    - (a) **refused, saying he deleted it; he brings it back himself** (recommended)
    - (b) brought back by the update

    *Default: (a).*

---

## 13. The epic's acceptance criteria, and which piece shows each

| Criterion (#192) | Shown by |
|---|---|
| A ticket's running-doc section, its ticket page and its completion report show the same parts in the same order | 192-9's test: the doc section, the Workshop pane and `ops writeup <KEY> --dry` give the same `data-part` ids in the same order. 192-1's order test. |
| A planned ticket's doc section shows its live step graph and design | 192-3: a step's box changes and the section shows it within one F3 poll, with no reload; the stored `v*.html` is byte-identical; G2's edit round-trip test |
| Running "Report on EntApps" twice gives one section with 2 versions | 192-4 and 192-8 |
| An agent update after he edited "Where it stands" leaves his words and adds one suggestion | 192-5 (and a second update still leaves exactly one) |
| The version history shows the Thursday snapshot by name | 192-6 |
| Telling a PM "change Where it stands to X" gives one new version with X and his words in the log; the panel shows X without a reload | 192-7, with F3 |
| `ops doc edit` from a seat without `--because` is refused | 192-7 |
| `npm test` passes; both typechecks exit 0; the middle panel, 1512 and 1920, light and dark | every piece's PR; screenshots on the UI pieces (192-3, 192-5, 192-6, 192-8, 192-9) |
