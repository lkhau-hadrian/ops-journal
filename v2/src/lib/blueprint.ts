// The blueprint look (gh#272): every diagram and Workshop page drawn like docs/ticket-workshop-wireframes.html,
// a technical schematic in the Console tokens. Built once here, as CSS text, so the app and a doc page
// read the same rules: the app puts BP_CSS on every page once (layout.tsx); a doc page is its own frame,
// so each live figure inlines BP_DRAW_CSS (plan-svg.ts). The plan card (#174), the Workshop (#193), the
// PM's roadmap (#195) and the master blueprint (#258) use these classes and components/blueprint.tsx's
// <BpDefs> (arrowheads, the hatch) and never invent their own. Tokens only, so light and dark read the same.
//
//   Ground     .bp-ground                the dot grid behind a drawing
//   Page       .bp-body > .bp-col > .bp-sec   ruled columns of sections, no gaps, no radii
//              .bp-sec-h (h4 + .bp-note)  a section's small uppercase head and its quiet note
//              .bp-slot-h, .bp-tabs       the middle panel's slot header; tabs over the inspector column
//   SVG        .bp-svg on the <svg>       its text in the body font, ink
//              .bp-part + a state         a drawn box: 1px stroke on the sheet, a fill only as a state tint
//              .bp-id .bp-t .bp-s .bp-s2 .bp-st .bp-kind .bp-k   the box's labels (ids in mono)
//              .bp-wire (.back .new .lit), .bp-wl, .bp-head       wires, haloed edge labels, arrowheads
//              .bp-chk                    a check on an edge (C1): dashed in the accent
//              .bp-led + an LED state     #200's status dot, drawn in SVG
//   Timeline   .bp-tl and its parts       hatched estimates, solid actuals, whiskers, the red now, finish marks
//   Phases     .bp-band (SVG) .bp-ph (HTML)   a roadmap's phase bands (gh#450): a ruled head strip, the span a dimension line
//   States     step boxes: st-waiting st-ready st-building st-in-review st-approved st-done st-stuck
//              agents:     st-off st-work st-review st-ok st-new st-you st-verify (the same tints)
//              a design:   st-gone, a part a proposal drops (struck through); .bp-wire.gone, a link it drops
//   Lit        .lit on a part, row or wire: the hover link between views
// Pure and client-safe: it is only text.

/** The page: ruled columns of sections, their heads, the slot header and tabs. */
export const BP_PAGE_CSS = `
.bp-body { display: grid; gap: 0; min-width: 0; }
.bp-col { display: grid; gap: 0; align-content: start; min-width: 0; }
.bp-col + .bp-col, .bp-col + .bp-col > .bp-sec { border-left: 1px solid var(--rule); }
.bp-sec { background: var(--sheet); border-bottom: 1px solid var(--rule); padding: 12px 16px 14px; min-width: 0; }
.bp-sec-h { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; margin-bottom: 8px; }
.bp-note { font-size: 12px; color: var(--ink-3); }
.bp-slot-h { display: flex; align-items: center; gap: 8px; padding: 8px 12px; background: var(--sheet); border-bottom: 1px solid var(--rule); font-size: 12px; color: var(--ink-2); }
.bp-slot-h b { font-size: 13px; color: var(--ink); }
.bp-tabs { display: flex; background: var(--sheet); border-bottom: 1px solid var(--rule); }
.bp-tabs > * { padding: 7px 12px; border: 0; border-right: 1px solid var(--rule); background: none; font: 13px var(--f-body); color: var(--ink-2); text-decoration: none; cursor: pointer; }
.bp-tabs > .on, .bp-tabs > [aria-selected="true"] { color: var(--ink); font-weight: 600; box-shadow: inset 0 -2px 0 var(--ink); }
.bp-mono, .bp-key { font-family: var(--f-mono); }
.bp-key { font-size: 12px; color: var(--ink-2); }
`;

/** The drawing: the ground, the boxes and their states, wires and labels, the LED, the timeline. All a figure needs on its own. */
export const BP_DRAW_CSS = `
.bp-ground { background-color: var(--sheet); background-image: radial-gradient(var(--rule) 1px, transparent 1px); background-size: 22px 22px; }
/* A drawing fits its frame and scrolls rather than shrink past what its labels can bear. */
.bp-svgf { overflow-x: auto; max-width: 100%; }
.bp-svgf > svg, .bp-svg { display: block; width: 100%; height: auto; }

/* ── the drawing ─────────────────────────────────────────────────────────── */
/* A section head, and a drawing's own caption (a state machine's name): small uppercase, letter-spaced. */
.bp-sec-h h4, .bp-h { margin: 0; font: 650 12px/1.45 var(--f-body); text-transform: uppercase; letter-spacing: .06em; color: var(--ink-2); }
/* :where keeps this base at element weight, so a label class (mono ids) always wins. */
:where(.bp-svg) text { font-family: var(--f-body); fill: var(--ink); }
.bp-part > rect { fill: var(--sheet); stroke: var(--ink-3); stroke-width: 1; }
.bp-part:focus-visible { outline: none; }
.bp-id { font: 10.5px var(--f-mono); fill: var(--ink-2); }
.bp-t { font-size: 12px; font-weight: 650; }
.bp-s { font-size: 11px; fill: var(--ink-2); }
.bp-s2 { font-size: 10.5px; fill: var(--ink-3); }
.bp-st { font-size: 10.5px; font-weight: 650; fill: var(--ink-2); }
.bp-new { font-size: 10px; font-weight: 650; fill: var(--bar); }
/* A design part: what kind of thing it is, small and uppercase, over its name. */
.bp-part.is-thing > rect { fill: var(--sheet-2); }
.bp-k { font-size: 9.5px; fill: var(--ink-3); text-transform: uppercase; letter-spacing: .05em; }
.bp-kind { font: 9.5px var(--f-mono); fill: var(--ink-3); letter-spacing: .04em; }
.bp-l { font-size: 11px; }
/* Not started is dashed (an agent not running is quiet too); ready is solid ink. */
.bp-part.st-waiting > rect, .bp-part.st-off > rect { stroke-dasharray: 4 3; }
.bp-part.st-off text { fill: var(--ink-3); }
.bp-part.st-ready > rect { stroke: var(--ink); }
.bp-part.st-building > rect, .bp-part.st-work > rect { fill: var(--bar-soft); stroke: var(--bar); }
.bp-part.st-in-review > rect, .bp-part.st-review > rect { fill: var(--sess-soft); stroke: var(--sess); }
.bp-part.st-ok > rect { stroke: var(--ok); }
.bp-part.st-approved > rect { stroke: var(--ok); stroke-width: 1.5; }
.bp-part.st-done > rect { fill: var(--ok-soft); stroke: var(--ok); }
.bp-part.st-stuck > rect { fill: var(--late-soft); stroke: var(--late); stroke-width: 1.5; }
.bp-part.st-new > rect { stroke: var(--bar); stroke-dasharray: 5 3; stroke-width: 1.5; }
.bp-part.st-you > rect { stroke: var(--ink); stroke-width: 1.5; }
/* A part a proposed design drops (gh#326): faint, struck through. */
.bp-part.st-gone > rect { stroke-dasharray: 2 3; }
.bp-part.st-gone text { fill: var(--ink-3); text-decoration: line-through; }
/* Plan to verify carries #207's needs-you blue. */
.bp-part.st-verify > rect { stroke: var(--now); stroke-width: 1.5; }
.bp-part.st-building .bp-st, .bp-part.st-work .bp-st { fill: var(--bar); }
.bp-part.st-in-review .bp-st, .bp-part.st-review .bp-st { fill: var(--sess); }
.bp-part.st-approved .bp-st, .bp-part.st-done .bp-st, .bp-part.st-ok .bp-st { fill: var(--ok); }
.bp-part.st-stuck .bp-st { fill: var(--late); }
.bp-part.st-verify .bp-st { fill: var(--now); }
/* A state machine's start state is drawn in ink. */
.bp-part.is-start > rect { stroke: var(--ink); }

.bp-wire { fill: none; stroke: var(--ink-3); stroke-width: 1.2; }
.bp-wire.back { stroke-dasharray: 4 3; }
.bp-wire.new { stroke: var(--bar); stroke-dasharray: 5 3; }
.bp-wire.gone { stroke-dasharray: 2 3; opacity: .5; }
.bp-head { fill: var(--ink-3); }
/* Edge labels: small italic annotations with a sheet halo, so they sit cleanly on the wires and the grid. */
.bp-wl { font-size: 10px; font-style: italic; fill: var(--ink-3); paint-order: stroke; stroke: var(--sheet); stroke-width: 4px; stroke-linejoin: round; }
.bp-chk > rect { fill: var(--sheet); stroke: var(--bar); stroke-dasharray: 3 2; }
.bp-chk text { font: 650 9.5px var(--f-mono); fill: var(--bar); }
.bp-hatch { stroke: var(--ink-3); stroke-width: 1.2; }

/* #200's LED in a drawing (status-dot.ts's states): blue works or needs you, yellow idle, red stuck, green only the merge left, a grey ring off. */
.bp-led { fill: var(--ink-3); }
.bp-led.working, .bp-led.waiting { fill: var(--now); }
.bp-led.idle { fill: var(--warn); }
.bp-led.stuck { fill: var(--late); }
.bp-led.done { fill: var(--ok); }
.bp-led.off { fill: var(--sheet); stroke: var(--ink-3); stroke-width: 1.5; }
.bp-led.none { visibility: hidden; }

/* Lit: the hover link between views; the part keeps its colour and draws heavier. */
.bp-part.lit > rect, .bp-part:focus-visible > rect { stroke-width: 2.5; }
.bp-wire.lit { stroke: var(--ink); stroke-width: 2; }

/* ── the timeline ────────────────────────────────────────────────────────── */
.bp-tl .grid { stroke: var(--rule-soft); }
.bp-tl .tick { font-size: 10px; fill: var(--ink-3); }
.bp-tl .rl { font-size: 11px; fill: var(--ink-2); }
/* Estimates are hatched (fill the rect with <BpDefs>' hatch); what happened is solid. */
.bp-tl .est { stroke: var(--ink-3); }
.bp-tl .act { fill: var(--ink-3); }
.bp-tl .act.work { fill: var(--bar); }
.bp-tl .act.rev { fill: var(--sess); }
.bp-tl .act.ok { fill: var(--ok); }
.bp-tl .act.stuck { fill: var(--late); }
.bp-tl .whisk { stroke: var(--ink-3); stroke-width: 1; }
.bp-tl .chk-row .est { stroke: var(--bar); stroke-dasharray: 3 2; }
.bp-tl .row-bg { fill: transparent; }
.bp-tl .lit .row-bg { fill: var(--bar-soft); stroke-width: 2.5; }
/* Finish marks are thin ink; "at your pace" is lighter and dashed; now is a thin red line. */
.bp-tl .mark { stroke: var(--ink); stroke-width: 1.5; }
.bp-tl .mark.lite { stroke: var(--ink-3); stroke-dasharray: 4 3; stroke-width: 1; }
.bp-tl .mark.now { stroke: var(--late); stroke-width: 1; }
.bp-tl .ml { font-size: 10.5px; font-weight: 650; }
.bp-tl .ml.lite { fill: var(--ink-3); font-weight: 400; }
.bp-tl .ml.now { fill: var(--late); }
.bp-tl .due { font-size: 10.5px; font-weight: 650; fill: var(--ok); }
.bp-tl .due.late { fill: var(--late); }

/* ── phase bands (gh#450) ────────────────────────────────────────────────── */
/* A band's head is a strip ruled in ink across the label and the track; its span is a dimension line, ticks at its
   ends and dotted extension lines down its rows. The unphased band is ruled dashed and its id left out. */
.bp-band .bp-band-h { fill: var(--sheet-2); }
.bp-band .bp-band-r { stroke: var(--ink-3); stroke-width: 1; }
.bp-band.none .bp-band-r { stroke-dasharray: 4 3; }
.bp-band .bp-dim { stroke: var(--ink-2); stroke-width: 1; fill: none; }
.bp-band .bp-ext { stroke: var(--ink-3); stroke-width: 1; stroke-dasharray: 2 3; }
.bp-band .bp-dim-l { font: 10.5px var(--f-mono); fill: var(--ink-2); paint-order: stroke; stroke: var(--sheet-2); stroke-width: 3px; stroke-linejoin: round; }
.bp-ph { display: flex; align-items: center; gap: 6px; min-width: 0; background: var(--sheet-2); border-top: 1px solid var(--ink-3); font: 650 11px/1 var(--f-body); letter-spacing: .06em; text-transform: uppercase; color: var(--ink-2); }
.bp-ph.none { border-top-style: dashed; color: var(--ink-3); }
.bp-ph-id { flex: none; padding: 1px 4px; border: 1px solid var(--ink-2); font: 650 10.5px/1.2 var(--f-mono); letter-spacing: 0; color: var(--ink); }
.bp-ph-n { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.bp-ph-c { flex: none; margin-left: auto; font: 400 11px var(--f-mono); letter-spacing: 0; text-transform: none; color: var(--ink-3); }

/* At work, a box breathes: its ease-in-out curve held a frame at a time, about 4 a second, so a page redraws it 4 times a
   second, not 60 (gh#395). Held still where data-still is set: off screen, or the tab hidden (still.ts). */
@media (prefers-reduced-motion: no-preference) {
  .bp-part.st-building > rect, .bp-part.st-work > rect { animation: bp-breathe 2.4s step-end infinite; }
}
@keyframes bp-breathe { 0%, 100% { fill-opacity: .99; } 10% { fill-opacity: .92; } 20% { fill-opacity: .78; } 30% { fill-opacity: .63; } 40%, 50% { fill-opacity: .56; } 60% { fill-opacity: .63; } 70% { fill-opacity: .78; } 80% { fill-opacity: .92; } 90% { fill-opacity: .99; } }
[data-still] .bp-part > rect { animation-play-state: paused; }
`;

/** Every blueprint rule, for the app. */
export const BP_CSS = BP_PAGE_CSS + BP_DRAW_CSS;
