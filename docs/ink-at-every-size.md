# Ink at every size (gh#190)

Lannon writes on Mission Control's pages with a pad. Today his ink is pinned to a section in
fixed page coordinates. So a page he has written on can't reflow: in the small middle panel it
keeps the width it was drawn at and shrinks to small print. The more he writes, the worse the
small view reads. And ink exists only on running docs.

This note designs the fix: **ink pinned to the words it's on.** Each mark is anchored to the
block it was drawn over (a paragraph, a list item, a table row, a card, a plan box). When the
page reflows, the mark moves with its block. Then every page can condense in the middle panel,
ink or no ink, and the same layer can go on every HTML view.

This is the design note the issue asks for. There is no code yet. Read against `main` at
e2bf7e3, 28 Nov 2026.

---

## 1. Where we start from

| Today | File |
|---|---|
| A mark is `{ s, pts \| box }`: the section id, then points in that section's own space (x from the column's left edge, y from the top of the section's page, at `DOC_W` = 1040). An arrow's ends are two `Anchor`s `{ s, x, y }`. Pressure is the third number of each `StrokePt`. | `src/lib/doc-ink.ts:13`, `:22` |
| `placed()` moves a mark into column space by adding its section's `top`. That is the only placement. | `src/lib/doc-ink.ts:57` |
| The layer: one SVG over the whole scaled column. It catches every pointer while a drawing tool is on (`touch-action: none`). It takes pressure only from `pointerType === "pen"`. A finger, a mouse and a pen all draw the same. | `v2/src/components/doc-ink-layer.tsx:133`, `:146`, `globals.css:1539` |
| The small view: below `FLOW_BELOW` (0.8), a page with **no** ink is laid out at the pane's own width. A page with ink keeps `PAGE_W` and is scaled down ("as drawn"). Picking up a pen lays every page out at `PAGE_W` again, so ink is always drawn on the fixed layout. | `v2/src/components/docs-reader.tsx:32`, `:132–134` |
| A section's page is in a sandboxed iframe with scripts but **no same-origin**. The reader can't read its DOM. A helper script, added when the page is served (never stored), reports the page's height and carries edits by `postMessage`. | `v2/src/lib/doc-frame.ts`, `v2/src/app/api/docs/[dept]/[doc]/s/[sid]/route.ts` |
| Storage: `~/.ops/docs/<dept>/<doc>/ink.json` `{ rev, at, shapes }`, saved whole about 400 ms after the pen lifts, under a lock. Every save appends what changed to `ink.log.jsonl`. | `src/lib/docs.ts:719–736` |
| `asWritten()`: a page whose ink was drawn before pages were shown for reading (#150) is still shown as written, so the page never changes under its ink. | `src/lib/docs.ts:704` |
| Save as PDF draws each section's ink over its page at `PAGE_W`, in section space. | `src/lib/doc-pdf.ts:45`, `:238` |
| The other HTML views have no layer: the plan card (`plan-view.tsx`, in the chat, on the map's panel and on the ticket page's Plan tab) with the scoreboard (`plan-score.tsx`), the Report on… preview (`report-on.tsx`, an `<iframe srcDoc sandbox="">` with **no scripts**), delivery reports (`stage-map.tsx:482`, `inbox-panel.tsx:120`, same-origin iframes), and the PR board (`prs-board.tsx`). | |

The ink there is today (read from `~/.ops/docs` on 28 Nov):

| Doc | Marks | Section | Drawn on | Newest version |
|---|---|---|---|---|
| legal/entapps-292 | 1 pen, 2 boxes | where-things-stand (living) | v41 | v41 |
| legal/legal | 1 pen (a dot) | 2026-11-18-accept-requests-up-front | v1 | v1 |
| mc/mc | 2 pen | where-things-stand (living), 2026-11-19-18-nov-four-fixes… | v6, v1 | v6, v1 |

All seven are on the newest version of their page, so they can convert exactly (§4). The living
summary is rewritten by the heartbeat every few minutes. Once it moves past v41, the three marks
on entapps-292 will sit over whatever is at those coordinates then. Anchoring them to their
blocks fixes that too.

**The rule for the whole design: a mark is never drawn over words it wasn't drawn over.** When
its words have moved, it moves with them. When it can't be placed on them (the block is gone, or
there's no room beside it), it becomes a small tick in the margin. It is never left floating over
something else.

---

## 2. What a block is

A **block** is the smallest piece of a page that a mark can belong to:

- a paragraph (`p`);
- a list item (`li`, `dt`, `dd`);
- a heading (`h1`–`h6`);
- a table row (`tr`; a cell is not a block, the row is);
- `blockquote`, `pre`, `figure`, `figcaption`, `caption`, `summary`;
- a picture (`img`, a top-level `svg`, `canvas`);
- a card: an element whose class says it is one (`panel`, `card`, `change`, `dec`, `ask`,
  `article`). A mark in a card's padding belongs to the card;
- in the app's own views, any element carrying `data-ink="<key>"`: a plan's step box, a design
  part, a scoreboard row, a PR row (§8).

An element is skipped when it is empty, zero-sized, or covers more than 80% of the page's height
(a wrapper). The body is never a block. What's inside a folded `<details>` is no block until it's
opened; its `<summary>` line is (gh#213: the browser still gives folded rows a box, below the page's
end). So a mark on the summary's folded "All tickets" table counts as not shown here while it's
folded, and lands on its row when he opens it.

### 2.1 The block finder

One function, `blockIndex(root)`, in `src/lib/ink-blocks.ts`. It walks the DOM and returns each
block's key, fingerprint and box:

```ts
type BlockBox = { k: string; t: string; q: string; x: number; y: number; w: number; h: number; pic?: 1; lh?: number };
```

- **`k`, the key:** the block's path from its nearest ancestor with an `id` (or a `data-ink`), as
  `tag:index` among same-tag siblings. For example `#mc-tickets>table:0>tbody:0>tr:5`, or `step:S2`
  for a plan box.
- **`t`, the fingerprint:** 8 hex digits of an FNV-1a hash of the block's text. The text has its
  whitespace collapsed and is lowercased; digits stay.
- **`q`, the opening words:** the block's first 80 characters of collapsed text. For a table row,
  its first cell (usually the ticket key: the row's identity).
- **`x, y, w, h`:** the box in the page's own CSS px, from the page's top-left.
- **`pic`:** set for a picture, whose marks scale with it (§5.3).
- **`lh`:** the line height of a text block.

The function is self-contained: no imports, no closures over module state. That lets the same
code run in three places:

1. **Inside a section's frame.** `doc-frame.ts` inlines `blockIndex.toString()` into the helper
   it already adds when the page is served.
2. **In the app's own DOM.** The plan card and the PR board call it directly.
3. **In the PDF's headless page.** `doc-pdf.ts` passes it to `page.evaluate`.

A unit test runs it two ways on a fake DOM tree (plain objects with `tagName`, `children`,
`textContent`, `getBoundingClientRect`): directly, and as its own `toString()` through
`new Function`. So a closure that sneaks in fails the test, not the frame.

### 2.2 What the frame says, and what it's asked

Three messages join the helper's existing ones (`h`, `goto`, `jump`, `html`):

| Direction | Message | When |
|---|---|---|
| frame → reader | `{ t: "blocks", w, n, list: BlockBox[] }`, where `w` is the frame's width and `n` the version shown | after load and fonts (with the first `h`), then after every resize, once things settle (120 ms) |
| reader → frame → reader | `{ t: "words", id, x1, x2, y, under? }` → `{ t: "words", id, k, r: [a, b], w: "the covered words", rect, lh }`, or `{ t: "words", id }` for none | at pen-up, for a mark drawn over text (§3.2); `under` for a pen mark, which may sit just below its line |
| reader → frame → reader | `{ t: "rects", list: [{ id, k, r, w }] }` → `{ t: "rects", list: [{ id, rects: Box[], r? }] }` | whenever `blocks` arrives, for that page's text-anchored marks. `k` is the block's key **as found now** (§5.1); `r` comes back when an edit moved the words |

- **`r` is a range of characters** in the block's collapsed text. It is not lowercased, so
  offsets map back to text nodes exactly. A block's text parts words at element boundaries
  where no space is written (between table cells, a card's heading and its paragraph), so a row
  reads "ENTAPPS-292 My Legal Requests", not "ENTAPPS-292My Legal Requests".
- **The covered words come from the browser's caret-from-point** (`caretRangeFromPoint`, or
  `caretPositionFromPoint`), probed at the stroke's two ends and widened to whole words. The
  browser gives the nearest caret however far away, so words count only when their box is under
  the stroke itself. A pen mark in the top 30% of a line, or under no words, is probed half a
  line higher too (an underline of the line above).
- **Each page's list is capped** at 2,000 blocks.
- **The reader takes `blocks` and `rects` only from that section's own frame**
  (`e.source === frame.contentWindow`). A page is agent-written and untrusted. The worst it could
  do is report wrong boxes for its own section, and what it reports is checked by `cleanInk` like
  everything else.

Nothing here changes a stored page. The helper is added at serve time, as it is today (DNT-1).

---

## 3. The anchor, and the mark

### 3.1 Its shape

```ts
/** Where a mark hooks on: a block on its section's page, as it was when the mark was drawn. */
export type BlockAt = {
  k: string; t: string; q: string;      // the block's key, fingerprint and opening words (§2.1)
  bx: number; by: number; bw: number; bh: number; // the block's box when drawn, in the mark's own space
  r?: [number, number];                 // the words under the mark: characters [a, b) of the block's text
  w?: string;                           // those words (≤ 60 chars), to find them again if the block is edited
  rx?: Box;                             // the words' box when drawn (the first line, if they wrapped)
};

export type Ink =
  | { id; kind: "pen" | "hl"; s; pts: StrokePt[]; color; w; z; at?: BlockAt; end?: BlockAt; lw?: number }
  | { id; kind: "sticky" | "rect" | "ellipse"; s; box; text; color; z; at?: BlockAt; end?: BlockAt; lw?: number }
  | { id; kind: "arrow"; from: Anchor & { at?: BlockAt }; to: Anchor & { at?: BlockAt }; text; color; z; lw?: number };
```

- **Every field there today stays**, with the same meaning. `s` and the points or box in section
  space are the fallback the issue asks for. Old code still reads a new file.
- **`at`** is the block the mark hooks on. **`end`** is a second block, only for a mark that spans
  several (§3.3).
- **`lw`** is the width of the page, in its own px, when the mark was drawn. When it's absent, the
  mark was drawn at `PAGE_W` (every old mark).
- **The mark's own geometry stays in section space**, where it is now: x from the rule's outer
  edge, y from the page's top. `bx, by, bw, bh` and `rx` are in that same space. Placement only
  ever uses differences between the two, so the 1 px rule offset cancels out.
- **`cleanInk` checks the new fields:**
  - `k` matches `^[\w#:>./@-]{1,200}$`;
  - `t` is 8 hex digits;
  - `q` and `w` are cut to 80 and 60 characters;
  - every number is finite, `bw` and `bh` are above 0, and `r` holds two integers in order.

  A bad `at` is dropped and the mark keeps its section anchor. It is never thrown away.

### 3.2 Which block a mark hooks on (at pen-up)

| The mark | Hooks on |
|---|---|
| Any mark | The block under its reference point: the centre of its bounding box (a sticky's top-left corner, as now). If that point is in no block (a margin), it hooks on the block **beside** it, the one whose vertical span holds the point's y. If none is beside it, the nearest block. |
| A highlighter stroke over text | The same block, plus the words under it (`r`, `w`, `rx`), asked from the frame. |
| A pen stroke over text that is at most 1.6 lines tall (an underline, a strike-through, a ring round a word or two) | The same, with words. |
| A pen stroke at least 2.5× as tall as it is wide that crosses two or more blocks (a bracket or bar down the margin) | `at` on the first block it touches, `end` on the last. |
| A box or oval drawn round two or more blocks | `at` on the block at its top-left corner, `end` on the block at its bottom-right. |
| Each end of an arrow | Its own block (`from.at`, `to.at`). Ends can be on two sections, as today. |

The mark is saved at once with its block. The words come back from the frame in a few
milliseconds and are written in before the 400 ms save. If they don't come, the mark stays
block-anchored, which is still correct.

### 3.3 Why these shapes

- **Handwriting must never be stretched,** so a pen stroke scales the same both ways (§5.1).
- **A box or oval has no handwriting in it,** so it may stretch to keep hugging what it was drawn
  round.
- **A bracket down three paragraphs should stay as long as those three paragraphs.** In the small
  view they get taller, so its two ends hook on the first and last one.
- **An underline should stay under its word.** In the small view the word moves to another line,
  so it hooks on the words, not just the paragraph.

---

## 4. How old ink converts (AC-2)

Old marks have only `s` and section-space geometry. Converting one means finding the block under
it, which only a browser laying the page out can do. So conversion runs in the reader, when a doc
with old marks is opened, at either size:

1. **The doc's GET says what to convert.** `GET /api/docs/<dept>/<doc>` returns
   `drawnOn: { <markId>: { v, as } }` for marks without `at`:
   - `v` is the version the mark was drawn on: the newest version added before the mark's first
     appearance in `ink.log.jsonl`;
   - `as` is `"read"` or `"written"`: whether it was drawn after `readFrom`, the same test
     `asWritten()` uses.

   This comes from a new `drawnOn(dept, doc)` in `docs.ts`.
2. **A hidden frame lays out that version.** For each (section, version, `as`), the reader mounts
   an off-screen frame at `PAGE_W` (`position: fixed; left: -20000px; visibility: hidden`). It
   loads that version of the page the way it was shown then:
   `/s/<sid>?v=<v>&as=<read|written>`. The `as` parameter is new; the route only chooses
   `forReading` or `withKit` with it, and stored HTML is untouched. Measured (`&m=1`), the summary's
   folded tickets are open: ink can only have been drawn on rows he could see, and the table is at
   the summary's end, so opening it moves nothing above it. That frame reports `blocks` (and `rects`).
3. **Each mark is anchored as if it had just been drawn there,** by the rules in §3.2, using its
   own section-space geometry against those blocks.
4. **The converted marks are saved** in one ordinary ink save, logged as `changed`. Their ids are
   the same, so `asWritten()` and the history log see the same marks.
5. **Until a section's marks are converted, that section keeps today's rule.** It stays at
   `PAGE_W`, scaled ("as drawn"). A page with old ink never reflows under marks that can't follow
   it yet. Conversion is one frame load, about a second, the first time the doc is opened.

Why this keeps old ink where it was:

- When the version is still the newest (all seven marks today), the hidden frame shows exactly
  the page he sees in full view. Placement against identical boxes is the identity (§5.1), so in
  full view every old mark draws on the same pixel as before.
- When the page has been rewritten since (the living summary, sooner or later), anchoring against
  the version it was **drawn on** means the mark then follows its words onto the new version.
  Today it stays at the old coordinates over the new text.
- When the version can't be loaded, or the hidden frame reports nothing within 8 s, the mark keeps
  its section anchor and is drawn as today. It's retried the next time the doc opens.

Conversion happens once per mark. After that, every placement is by block.

---

## 5. Placing a mark on the page as it is now

`placeOn(mark, blocks, rects, view)` in `src/lib/ink-anchor.ts` is pure: no DOM, tested in Node.
It returns one of three results:

- the mark in layer space, with a scale `k`;
- a tick: which block it belongs to, and why;
- `null`: the mark's section isn't on this view.

### 5.1 Finding its block now

Tried in this order, using that page's `blocks` list:

| # | Test | Means | Then |
|---|---|---|---|
| 1 | Same key, same fingerprint | Unchanged | Place on it |
| 2 | Same fingerprint at another key (when several match, the one nearest the old key in document order) | It moved (a row re-sorted, a paragraph pushed down) | Place on it |
| 3 | Same key, different fingerprint, opening words still similar (Jaccard of word sets ≥ 0.5) | It was edited (in a living summary, "32 done" became "33 done") | Place on it, and look for the words `w` again inside it |
| 4 | Another key whose opening words are similar (best score ≥ 0.6) | It moved and was edited | Place on it, and look for the words again |
| 5 | None of these | The block is gone | A tick (§6.3) |

Words looked for again: `w` is searched for in the block's text, and the nearest match to the old
offset becomes the new `r`. If the words aren't there any more, the mark falls back to the block
alone, which is still on the right paragraph.

### 5.2 Where on the block, and how big

Let **B** be the block's box when drawn, **B′** its box now, and **ref** the mark's reference point
(§3.2).

- **A pen stroke or a sticky** keeps its shape:
  - `k = min(1, B′.w / B.w)`: never larger than drawn, smaller when its block got narrower;
  - `ref′ = B′.origin + ((ref − B.origin) / B.size) × B′.size`: the same spot, as fractions of the
    box;
  - every point `p′ = ref′ + k × (p − ref)`;
  - the stroke's width is multiplied by `k` too, so a smaller mark looks the same, just smaller.
    Pressure is untouched.
- **A box or oval** maps its two corners by fractions of B → B′, or of `at` → `end` for a span. It
  keeps hugging what it was drawn round.
- **A span stroke** (§3.3) maps x as a pen stroke does. Its y runs linearly from `at`'s place to
  `end`'s place, so it stays as long as what it brackets.
- **A mark on words:**
  - **R** is the words' box when drawn (`rx`) and **R′** their first box now (from `rects`);
  - when the words are still on one line: `p′ = R′.origin + (p − R.origin) × (R′.h / R.h)`, with x
    also scaled by `R′.w / R.w`. Same font means the same size; a different look means it follows
    the font;
  - when the words now wrap over several lines:
    - **a highlighter is redrawn as a band over each line's piece of the words**: same colour, same
      0.38 opacity, rounded ends. A highlight stays on its words, which a hand-drawn stroke can't
      do across a line break;
    - **a flat pen line** (a strike-through or an underline, half a line tall or less) is drawn the
      same way, a line over each piece, at the pen's width, so every word it struck stays struck
      (changed in gh#212, after a strike drawn in the middle panel lost half its words in full view);
    - **any other pen mark on words** (a ring, a scribble) is placed on the first piece, its x
      squeezed to that piece's width;
  - in full view, at the width it was drawn, R′ = R and the stroke is drawn exactly as he made it.
- **An arrow** places each end by its own block and redraws the curve between them.

**Full view is exact:** at the width a mark was drawn at, B′ = B and k = 1, so every formula above
gives back the point he drew. The full view at 1512 and at 1920 is the same `PAGE_W` layout,
scaled, so both are exact.

**A mark never leaves its page.** After placing, a mark that would stick out past the page's right
edge is shifted left to fit. One wider than the page is scaled down further.

### 5.3 Pictures

A mark on a screenshot or a plan picture hooks on the picture (`pic`). A picture scales the same
both ways, so fractions plus `k = B′.w / B.w` keep a ring round a button on the same button
however small the picture gets. This is what makes ink on a digest's before/after shots useful in
the middle panel.

---

## 6. The small view (the middle panel)

### 6.1 Every page reflows

- `reflow = scale < FLOW_BELOW`. That drops `tool === "read"` and `!inked.has(id)`. A page with ink
  is laid out at the pane's own width exactly like one without, and its marks are redrawn on their
  blocks (AC-1).
- The "as drawn" badge and the `fixed` prop go away. The one exception is §4, step 5: a section whose old
  marks aren't converted yet.
- **Picking up a pen no longer lays the pages out at `PAGE_W`.** Anchors don't depend on the layout,
  so he can draw at any size and the page doesn't jump when he picks up the pen.
  - A mark drawn in the small view stores the block boxes and `lw` of the small view.
  - In full view `k = min(1, …)` = 1: it keeps the size he drew it, at the same spot on its block.

### 6.2 Too small to read: a tick

A mark is drawn when its scale on screen, `k ×` the section's own on-screen scale, is at least
**0.4**:

- a reflowed page is at 1:1 on screen;
- a fixed one is at the column's scale, 0.8–1.

Below 0.4, a mark becomes a **tick**, but only a mark whose point is to be read:

| Mark | Can become a tick |
|---|---|
| Pen stroke with a box of 40 px or more (handwriting, a drawing) | yes |
| Sticky note | yes (its 15 px text is unreadable below 0.4) |
| Pen stroke under 40 px (a check, a dot, a star) | no: still visible small |
| Highlight, mark on words, box, oval, arrow | no: they sit on their words or blocks at full size, or hug them |

A margin mark (its reference point outside its block's box, beside it) is drawn only if the space
beside the block holds it at its scale. Otherwise it is a tick. So handwriting from the full view's
margin is never laid over the condensed paragraph.

**A tick:**

- an 18 px pill at the right edge of its block's first line, reading `✎ 3`: how many of that
  block's marks are ticks, in the colour of the newest;
- one tick per block;
- it takes a click or tap from anything (pen, finger, mouse) in any tool;
- it hides with Show ink;
- tapping it opens full view at that spot:
  - on a doc, the existing "Full view ↗" target with the block named:
    `/docs/<dept>/<doc>#s=<sid>&m=<markId>`. Full view scrolls so the block sits a third of the way
    down, and its marks pulse once;
  - on the plan and report views, their own full view (§8).

The threshold sits in one constant (`TINY = 0.4`). Where it falls in practice:

- the middle panel opens at 640 px (`drawer.tsx` `DEF.doc`), about 580 px of text column against
  about 940 px for a typical block in full view, so k ≈ 0.6;
- at its narrowest, 480 px (`DOC_MIN`), k ≈ 0.45;
- so ordinary writing is drawn at every middle-panel width. Ticks are for narrower places: a
  plan card in the chat, a wrapped plan picture, a shrunken screenshot.

### 6.3 When a block is gone

- **A mark whose block is gone** (step 5 in §5.1) is a tick at the nearest surviving block before
  it in document order, at either size. Its glyph is hollow (`✎?`) and its title says "the text
  this was on has changed".
- **Tapping that tick** opens a small card showing the mark on its own (its geometry in a
  thumbnail SVG), when it was drawn, and the words it was on (`q`), with two actions:
  - **Delete;**
  - **Put it here:** it re-anchors on the block the tick sits at, keeping its fraction.
- **Nothing is ever deleted by itself.**
- **For a view whose blocks are data** (a PR that merged out of the board's window, a step removed
  from a plan revision), the same rule applies. The toolbar adds "N marks whose place is gone" so
  they can be found.

### 6.4 Things that keep it steady

- **A section doesn't reload under a pen that's down.** The summary's `redo` reload, a new version
  and an edit wait for pen-up.
- **While a stroke is being drawn, the pane's scroll is held.** A palm resting on a touchscreen
  can't move the page under the pen.
- **The page he was reading stays in place** when the pane resizes between the two layouts. The
  existing `reading` scroll restore stays.
- **Placement re-runs only when `blocks` or `rects` arrive.** That's once per load or resize per
  page, not per frame. It's O(marks).

---

## 7. Pen first: palm rejection (AC-4)

The pad already reports `pointerType: "pen"`: pressure works, and `pressure()` only reads it for
a pen. The rules:

| Pointer | With a drawing tool on | In Read |
|---|---|---|
| Pen tip | draws with the tool, with pressure | reads: clicks links and folds, selects text |
| Pen eraser end (`buttons & 32`) | erases, whatever tool is on | reads |
| Finger (`touch`) | **scrolls** natively, with momentum. It never draws or erases. | scrolls |
| Trackpad, two fingers (a wheel) | scrolls (a wheel event over the layer goes to the pane) | scrolls |
| Mouse or trackpad click-drag | draws **until a pen has been seen**; after that, nothing (see below) | reads |

**Pen only.** The first time a pen touches any ink layer, "Pen only" turns on. It's a switch on the
toolbar, remembered per machine (`useKept`, `mc-ink-pen-only`).

- With it on, the mouse no longer draws, so a stray click-drag never leaves a line.
- On a laptop with no pad, it never turns on and the mouse draws as today.
- The first time it turns on, a toast says so in one line, with the way to turn it off.

How the browser is made to do it:

- **The layer takes `touch-action: pan-x pan-y`, not `none`.** Fingers scroll natively, and their
  pointers are ignored for drawing (`pointerType === "touch"` returns early).
- **On iPad Safari a Pencil would scroll too.** A non-passive `touchstart` on the layer cancels
  only the stylus's touches (`touch.touchType === "stylus"`), so the Pencil draws and fingers
  scroll.
- **On a Mac with a pad** there is no touch at all: the pen gives pointer events and the trackpad
  gives wheels.
- **While a pen is down, every other pointer is ignored,** and so is a second pen pointer.
- **A pointer that began before the pen** (a resting palm) never drew in the first place.
- **The pen's coalesced points are taken,** as now (`getCoalescedEvents`), so a fast stroke is
  smooth.

A rejected alternative: making the layer ignore pointers entirely, and having each frame's helper
forward pen events from inside the page. It would leave mouse clicks working in draw mode. But a
stroke or an arrow that crosses from one section's frame into another depends on pointer capture
across frames, which browsers don't do alike. Strokes across sections and arrows between them
already work with the one layer, so the layer stays. In draw mode a mouse click doesn't reach the
page (as today); Esc or V goes back to Read.

**Out of scope:** Chrome on Android, where a pen can be taken for a pan. The pad on the Mac and an
iPad are the targets.

---

## 8. One layer on every HTML view (AC-3)

### 8.1 The layer, split from the docs reader

The layer becomes host-agnostic. It is given **surfaces**: each is a section, a picture or a
board, and gives:

```ts
type Surface = {
  id: string;                          // the mark's `s`
  origin: Pt; unit: number;            // its top-left in the layer, and layer units per surface px
  blocks: BlockBox[] | null;           // null until it has reported
  words(q): Promise<Words | null>;     // §2.2, at pen-up
  rects(list): Promise<RangeRects>;    // §2.2
  dark?: boolean;                      // the surface's ground, for the "ink" colour (§8.4)
};
```

There are two kinds of host:

- **`FrameSurface`:** a page in a sandboxed frame, which reports through the helper (docs, the
  report preview);
- **`DomSurface`:** an element in the app's own DOM, or in a same-origin frame (plan card,
  scoreboard, PR board, delivery reports). It calls `blockIndex` directly, and reads words and
  rects with the DOM's Range API.

`InkLayer`, `InkToolbar` and `useInk` stay in `doc-ink-layer.tsx`, renamed in place to
`ink-layer.tsx` with the same exports. A small `<Inked view=… >` wrapper puts an absolutely
positioned layer over any container, sized to its scroll size, with that container as one
`DomSurface`.

The toolbar is the same everywhere: pen, highlighter, sticky, box, oval, arrow, eraser, the
colours, undo/redo, Show ink, Pen only, Saved.

- Where the view is narrow (the plan card in the chat), it folds to one pen button and the Show ink
  switch, and opens on tap.
- The keys are as now: V P H N R O A E, Esc, ⌘Z / ⇧⌘Z.

### 8.2 Saved per view

Docs keep their file. Every other view gets the same format beside them:

| View | Its ink | Shown on |
|---|---|---|
| A running doc | `~/.ops/docs/<dept>/<doc>/ink.json` (unchanged) | /docs, and the middle panel (`DocPanel`) |
| A plan | `~/.ops/ink/plan/<KEY>.json` | the ticket page's Plan tab (card and scoreboard), the plan card in the chat, the map's panel |
| A Report on… draft | `~/.ops/ink/report-on/<draftId>.json` | its preview |
| A delivery report | `~/.ops/ink/report/<SUB>/<id>.json` | the stage map's report overlay, the inbox's report |
| The PR board | `~/.ops/ink/prs.json` | /prs |

- **One store.** `src/lib/ink-store.ts` takes `readInk`/`saveInk` out of `docs.ts`: the lock, the
  `rev`, the `.log.jsonl`, `cleanInk`. Docs call it with their path. `OPS_INK` moves the root for
  tests, as `OPS_DOCS` does for docs.
- **One route.** `GET|PUT /api/ink/<view>` for the new views. The view must match
  `plan/<KEY>`, `report-on/<id>`, `report/<SUB>/<id>` or `prs`; anything else is a 400. The docs
  keep `/api/docs/<dept>/<doc>/ink`. `useInk` already takes its URL, and the beacon on leaving goes
  to the same URL.
- **A mark shows wherever its block is drawn.** The plan card in the chat has no scoreboard, so a
  mark on a scoreboard row simply isn't on that view. That isn't a gone block. Each host says which
  surfaces it draws, and the gone-block rule (§6.3) runs only for a surface that is drawn and lacks
  the block.

### 8.3 The views, one by one

- **Running docs.** §2–§7, in the reader that exists.
- **A plan's pictures and the ticket page's Plan tab.**
  - Keys: each step box gets `data-ink="step:<id>"`, each design part `part:<id>`, each state
    `state:<machine>/<state>`, the summary `plan:sum`, each warning `plan:warn:<i>`, and each
    scoreboard row `score:<step>`.
  - Step and part ids last across revisions, so a note on S2 stays on S2 when the Planner redraws
    the plan as r3.
  - The pictures are SVG scaled to the card. A narrow card wraps the graph three to a row, the
    boxes move, and the marks follow.
  - Full view is the ticket page's Plan tab: a tick in the chat's compact card opens
    `/t/<dept>/<KEY>?tab=plan#m=<markId>`.
- **The report preview, and the filed report.**
  - The Report on… preview's frame gets the helper. Its `sandbox=""` becomes
    `sandbox="allow-scripts"`, still with no same-origin. A `<meta http-equiv=Content-Security-Policy>`
    carrying `FRAME_CSP` goes first in the `srcDoc`, so the preview has exactly the posture of a
    section frame today. Policies only add up, so an agent's own meta can't loosen it.
  - The same `PreviewFrame` serves the two other "new section" previews (Add to doc in
    `doc-panel.tsx`, the end of a meeting in `meeting-end.tsx`), so they get the layer with it
    (Q4).
  - When Add files the report, its draft's ink is copied into each target doc's `ink.json`, on the
    new section's id. Block anchors are relative to the page, and the section's page is the same
    HTML under the doc's look, so the marks land on the same words.
  - The filed report is then a doc section and is inked as one.
  - Delivery reports (`/api/report/<SUB>/<id>/index.html`) are shown in same-origin frames, so the
    host reads them as a `DomSurface` with no helper (Q6).
- **The PR view.**
  - /prs: each row gets `data-ink="pr:<repo>#<n>"`, each lane `lane:<on>`, and each scoreboard row
    `score:<KEY>/<step>`.
  - A note on a PR follows it when it moves lanes, and is a gone-block tick once the PR leaves the
    window (§6.3).

Not in this issue: the flow map's own sketch layer. It is a canvas in the map's space that
already pans and zooms with the tree (`sketch-layer.tsx`), not an HTML page.

### 8.4 Light and dark

Ink colours stay names (`ink`, `blue`, …), and the layer chooses the hex for the ground they're on:

- a doc page is always light, except navy, where "ink" draws white as it does today;
- a `DomSurface` is dark when the app is (`prefers-color-scheme` and `data-theme`, the same test
  `globals.css` uses). There, "ink" draws `#e9ecf1`, and the highlighter's opacity drops from 0.38
  to 0.30 so text stays readable through it;
- stickies keep their pastel and dark text on both grounds.

The ticks, the gone-block card and the folded toolbar take the app's tokens, so they follow the
theme.

---

## 9. What changes where

| File | Change | Piece |
|---|---|---|
| `src/lib/ink-blocks.ts` (new) | `blockIndex`, `textOf`, `wordsAt`, `rangeRects`: self-contained, DOM-only | 2 |
| `src/lib/ink-anchor.ts` (new) | `anchorOn`, `withWords`, `findBlock`, `placeOn`, `isTiny`, `spanOf`, `goneNear`, `fingerprint`, `refind`, highlight bands | 1 |
| `src/lib/doc-ink.ts` | `BlockAt`; `Ink` gains `at`, `end`, `lw`; `cleanAt`, and `cleanInk` checks them; `placed` stays as the fallback | 1 |
| `v2/src/lib/doc-frame.ts` | the helper reports `blocks` and answers `words` and `rects` | 2 |
| `v2/src/app/api/docs/[dept]/[doc]/s/[sid]/route.ts` | `?as=read\|written` for an older version | 4 |
| `v2/src/app/api/docs/[dept]/[doc]/route.ts`, `src/lib/docs.ts` | `drawnOn` for unconverted marks | 4 |
| `v2/src/components/docs-reader.tsx` | layout carries each section's blocks and unit; every page reflows; the measuring frames | 3, 4 |
| `v2/src/components/doc-ink-layer.tsx` → `ink-layer.tsx` | surfaces; anchoring at pen-up; placement; ticks; Pen only | 3, 5, 6, 7 |
| `src/lib/ink-store.ts` (new), `v2/src/app/api/ink/[...view]/route.ts` (new) | one store, one route for the new views | 7 |
| `plan-view.tsx`, `plan-score.tsx`, `t/[dept]/[key]/page.tsx` | `data-ink` keys, `<Inked view="plan/<KEY>">` | 7 |
| `report-on.tsx`, `doc-panel.tsx`, `meeting-end.tsx`, `stage-map.tsx`, `inbox-panel.tsx`, `src/lib/report-on.ts` | `PreviewFrame`; ink carried on Add; delivery reports | 8 |
| `prs-board.tsx` | `data-ink` keys, `<Inked view="prs">` | 9 |
| `src/lib/doc-pdf.ts` | `inkOverlay` places by block, running `blockIndex` in the headless page | 10 |
| `v2/src/app/globals.css` | `touch-action`, the tick, the gone card, the folded toolbar | 3, 5, 6, 7 |

**Untouched:**

- every stored section page (`s/<sid>/v<n>.html` and `.txt`);
- `asWritten()` and when a page is shown for reading;
- the look switch and its confirm;
- the flow map's sketch;
- where the doc ink files live.

---

## 10. The build pieces, in order

Each piece is its own PR, under 600 lines including its tests. Each ends with `npm test` and both
typechecks (`npm run typecheck`, `cd v2 && npm run typecheck`) at 0.

1. **Anchors, pure.** `ink-anchor.ts` and the `doc-ink.ts` type and `cleanInk` changes. Nothing
   visible yet.
   - Tests:
     - full view is exact (B′ = B gives the same points);
     - a paragraph at 1038 → 520 px keeps a stroke inside it;
     - the five find-the-block steps (same, moved, edited, moved and edited, gone);
     - words found again after an edit;
     - a span bracket keeps its length;
     - a box hugs its block;
     - highlight bands over two lines;
     - `isTiny` for each kind;
     - a bad `at` is dropped and the mark kept.
2. **The frame says where its blocks are.** `ink-blocks.ts` and the helper's three messages. Still
   nothing visible.
   - Tests: `blockIndex` on a fake tree (keys, fingerprints, cards, wrappers skipped), and run again
     from its own `toString()`; text offsets map back to text nodes.
3. **The reader places by block; every page reflows (AC-1).**
   - Surfaces in the layer; new marks anchored at pen-up, at any size; `reflow` without the ink
     test; marks re-placed when `blocks` and `rects` arrive.
   - The pen no longer re-lays the pages.
   - Old marks are still drawn by their section, on sections kept fixed.
4. **Old ink converts (AC-2).** `drawnOn`, `?as=`, the hidden measuring frames, the one save.
   - Tests: `drawnOn` from a log and versions; a mark converted against a fixture page places
     within 0.5 px of where `placed()` put it.
   - The real check runs on a copy of `~/.ops/docs` (§11).
5. **The small view.** Ticks; margin marks kept off the text; gone-block ticks and their card;
   tapping through to full view with `#m=`, and the pulse.
6. **Pen first (AC-4).** `touch-action`, the stylus `touchstart`, touch ignored, the eraser end,
   Pen only with its toast, the scroll held while drawing, no reload under the pen.
7. **One layer for every view, starting with the plan (AC-3).** `ink-store.ts`, `/api/ink`,
   `DomSurface`, `<Inked>`, the folded toolbar, dark ground; the plan card and scoreboard keys; the
   ticket page's Plan tab; the plan card in the chat and on the map.
8. **Reports.** `PreviewFrame` with the helper and the CSP meta (Report on…, Add to doc, the end of
   a meeting); the draft's ink carried into each doc on Add; delivery reports as a `DomSurface`.
9. **The PR view.** /prs keys and its layer.
10. **The PDF follows the blocks, and the size checks (AC-5).**
    - `inkOverlay` places by block.
    - `v2/e2e/ink.spec.ts` runs against a spare port:
      1. draw a pen stroke over a fixture paragraph at 1920, with synthetic `pointerType: "pen"`
         events;
      2. at the middle panel's width, check the section's frame is the pane's width (it flows) and
         the stroke's box is inside the paragraph's reported box;
      3. toggle Show ink on each view listed and count the marks;
      4. a touch drag scrolls and adds no mark (CDP `synthesizeScrollGesture` with a touch source);
         a pen adds one;
      5. screenshots at the middle panel, 1512 and 1920, light and dark.

Pieces 1–6 give Lannon the docs working at every size with his pad. 7–9 put the same layer on the
other views. 10 makes the PDF match and proves it all at the three sizes.

---

## 11. How it's checked without touching his live app

- **The live V2 on :3010 runs `main`'s code against the real `~/.ops`. It is never restarted from
  this work.**
- **Every check runs on a spare port with copies of his data:** `cd v2 && OPS_DOCS=<copy>
  OPS_INK=<copy> npx next dev -p 3190`. This matters because `main`'s `cleanInk` drops the new
  `at` field. If this branch converted the real ink, and he then drew in the live app, the next
  save would write the marks back without their anchors. Until this merges and the live app runs
  the new code, the real `~/.ops/docs/*/ink.json` is read but never written by this branch.
- **After merge:** the live app picks the code up on its next restart, whenever that is (no
  restart per merge). The first time each of the three docs is opened, its marks convert (§4).
- **DNT-1 is checked by a test.** After converting and drawing on a doc in a temp `OPS_DOCS`, every
  `s/*/v*.html` and `v*.txt` hashes the same as before.
- **On his pad:** piece 6 and piece 3 each end with him drawing on the middle panel and full view.
  The e2e only proves the pointer rules; whether it feels right is his to say.

---

## 12. Edge cases

| Case | What happens |
|---|---|
| The living summary is rewritten while he reads | Its frame reloads after pen-up, reports new blocks, and marks follow their rows by key and fingerprint. A row that's gone is a hollow tick. |
| Two identical rows ("—" in every cell) | Step 2 of §5.1 takes the match nearest the old key. If the order changes too, a mark on one blank row can land on another blank row: the same words, so the rule holds. |
| A mark over two sections (a stroke that crosses the gap) | It hooks on the section under its centre, as now. If it spans blocks, `end` is on the other section's block, and both are placed. |
| A sticky dragged to another spot | It re-anchors at drop on the block under its new corner, on any section, now that every section has blocks (the `fixed` filter goes). |
| A page with no blocks at all (one big image, or nothing) | The image is a block. If there's truly nothing, the mark hooks on the page itself: key `:page`, the page's box. It scales with the page and never ticks for being gone. |
| An older version shown from History | It has its own blocks. Marks whose blocks aren't on it are hollow ticks while that version is shown. |
| The look is switched | Blocks re-report under the new look. Fingerprints don't change (text, not style), so marks follow, and word marks follow the new font size. The confirm text stays as it is (the untouched list in §9). |
| The frame never reports (a broken page) | That section's marks use their section anchor, and the section stays fixed, as today. |
| A step removed from a plan revision | A gone-block tick on the plan, with "N marks whose place is gone" on the toolbar. |
| A marked Report on… draft that is cancelled | Its ink file stays under `~/.ops/ink/report-on/` with the draft's own file. Nothing is copied anywhere. |

---

## 13. Open questions, each with a default

The default is what gets built unless Lannon says otherwise.

| # | Question | Default |
|---|---|---|
| Q1 | Drawing in the middle panel: allowed, or full view only? | **Allowed.** Anchors don't care about size. He said annotating at every size should feel natural. |
| Q2 | "Pen only" turns on by itself the first time a pen is seen? | **Yes**, with the switch on the toolbar and a one-line toast. |
| Q3 | Tapping a tick: open full view in a new tab, or widen the drawer? | **A new tab**, like the existing "Full view ↗". |
| Q4 | The other two section previews (Add to doc, end of a meeting) get the layer with Report on…? | **Yes**: one shared `PreviewFrame`. |
| Q5 | Ink drawn on a Report on… preview goes into the doc on Add? | **Yes**, onto the new section in each doc. |
| Q6 | "Filed report" includes the delivery reports in the stage map and inbox, as well as the filed Report on… section? | **Yes.** |
| Q7 | "The PR view" means /prs (PRs in flight)? | **Yes.** Say if it meant the PR panel in the ticket's workspace instead. |
| Q8 | The tick threshold: 0.4 of the size drawn? | **0.4** (`TINY`), so writing is drawn at every middle-panel width; one constant to tune after he's used it. |
| Q9 | A mark whose words are gone: a hollow tick, or drawn faded where it was? | **A hollow tick.** It never sits over words it wasn't on. |
| Q10 | Pages kept as written for old ink (`asWritten`): once their marks are converted, may they show for reading? | **Not in this issue.** It becomes safe, so it can be its own small follow-up. |

---

## 14. The acceptance criteria, and what shows each

| | Shown by |
|---|---|
| **AC-1** A stroke drawn in full view over a paragraph is over the same paragraph in the small middle panel, and that page reflows like an ink-free one | Piece 1's placement tests; piece 3 in the reader; piece 10's e2e (the frame is the pane's width, and the stroke is inside the paragraph's box); screenshots at the middle panel |
| **AC-2** Old ink shows where it did | Piece 4: conversion against the drawn-on version, tested to within 0.5 px; checked on a copy of the three real docs in full view, mark by mark |
| **AC-3** Toggling Show ink hides and shows marks on every view listed | Pieces 3, 7, 8, 9; piece 10's e2e toggles it on docs, the plan (Plan tab and chat card), the report preview, a delivery report and /prs |
| **AC-4** A finger scrolls; the pen draws | Piece 6; piece 10's e2e (a touch scroll gesture moves the pane and adds no mark, a pen adds one); and Lannon on his pad |
| **AC-5** `npm test` passes; both typechecks exit 0; checked at the middle panel, 1512 and 1920 full view, light and dark | Every piece's PR; piece 10's screenshots |
| **DNT-1** Stored section HTML untouched; ink stays its own file | The helper is added at serve time only; conversion writes only `ink.json`; the hash test in §11 |
