"use client";
// The Stream Deck as a controller. Every press on the deck arrives over
// /api/pad/stream, so the highlight moves even while another app has focus.
// Only the Mission Control window you used last gets the presses.
// Arrows move a white frame across what can be picked (hover, not select);
// Select clicks it; Back goes back a page; Star saves the framed line;
// Digest presses the ticket's Build digest bar (opens it, or builds it the first time).
// Nothing here takes keyboard focus, so typing elsewhere is never interrupted.
//
// A Claude reply in the middle panel has two levels, like a console menu. The
// frame moves over its rows (a titled section, a paragraph, a list, a table);
// Select steps into the row, where the arrows move over its parts (a bullet,
// a paragraph, a table cell, moving like a spreadsheet); Back steps out.
// Select on a part flashes it and opens it large over a blurred page, with
// where it came from above it. View does the same for whatever the frame is
// on, so a whole row or table can be seen at once. Note in the preview adds
// what it shows to the ticket's notes; Up and Down move over its rows (Goal,
// You asked, the piece). Back closes the preview. Notes opens
// the ticket's notes page, and from there goes back to the ticket. Multi turns
// on picking: OK picks parts of replies, Note saves them all as one entry.
// On a notes page, Note ↑ / Note ↓ add a cell of your own above or below the
// entry the frame is on, at the same level (it takes that number, the rest
// move down); OK on a cell opens it for typing; Delete removes the entry.
import { useCallback, useEffect, useRef, useState } from "react";
import { Scannable } from "./scannable";
import { NoteEditor } from "./note-editor";
import { usePathname, useRouter } from "next/navigation";

// What the frame can land on: sidebar destinations and tickets, the Today
// cards and lists, the ticket's fold headers and lines, and anything marked data-pad.
// A row of a Claude reply: its digest line, a titled section, or one block of
// the untitled part (a paragraph, a list, a table, a code block); on a notes
// page, one noted card.
const ROW = [".desk-x-digest", ".desk-x-row", ".desk-x-lead > div > *", ".desk-x-blocks > *", ".note-card", ".ml-cell"].map((x) => `.desk-x-turn.claude ${x}`).join(", ");
// The parts inside a row. A part that holds another part (a cell's paragraph) gives way to it.
const PART = "li, td, th, p, pre, blockquote";
const PICKABLE = `.sb-nav, .sb-row, .desk-fold-h, .desk-ln, .desk-sv-body, .desk-sv-digest, [data-pad], .ml-cell, .desk-sq, ${ROW}`;
type Dir = "up" | "down" | "left" | "right";
// What opens something when clicked: a link to another page, a sidebar row, a
// line that opens the middle panel, a saved row, the digest bar, the fold headers.
const OPENS = "a[href^='/'], .sb-row, .desk-ln, .desk-sv-body, .desk-sv-digest, .desk-fold-h";

const isRow = (el: Element) => el.matches(ROW);
const partsOf = (row: Element) => { const ps = [...row.querySelectorAll(PART)]; return ps.filter((p) => !ps.some((q) => q !== p && p.contains(q))); };
// Whether the first solid background behind an element is light.
const onLight = (el: Element) => {
  for (let x: Element | null = el; x; x = x.parentElement) {
    const m = getComputedStyle(x).backgroundColor.match(/[\d.]+/g); if (!m) continue;
    const [r, g, b, a = "1"] = m.map(String); if (+a < 0.5) continue;
    return 0.2126 * +r + 0.7152 * +g + 0.0722 * +b > 160;
  }
  return false;
};
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
// On screen: laid out, and not scrolled out of view inside its column (a Last
// said line far above the panel's top must not be a target the frame can't show).
// Laid out on the page: something the frame can move to. A thing scrolled out of
// its column still counts, so ▲ ▼ keep going and the column scrolls to it.
const visible = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && el.closest("[hidden]") === null; };
// The scrolling box an element lives in (Last said, the notes, the sidebar list,
// the desk, the reply, the page), and whether the element is inside its view.
const SCROLLERS = ".desk-said-feed, .notes-read, .su-body, .sb-list, .desk-x-body, .pad-pv-stack, [data-pad-zone], main";
// The box that actually scrolls: one of those, taller than it shows, and set to scroll (not just overflowing).
const scrollerOf = (el: Element) => { for (let x = el.parentElement; x; x = x.parentElement) { if (x.matches(SCROLLERS) && x.scrollHeight > x.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(x).overflowY)) return x; } return null; };
const inView = (el: Element) => {
  const r = el.getBoundingClientRect(); if (r.bottom < 0 || r.top > innerHeight) return false;
  const box = scrollerOf(el)?.getBoundingClientRect(); return !box || (r.bottom > box.top + 2 && r.top < box.bottom - 2);
};
const keyOf = (el: Element) => el.getAttribute("data-pad") || el.getAttribute("href") || el.textContent?.slice(0, 80) || "";

// What the preview shows for a part: its own content, and where it sits (the
// section title, and a table cell's column heading and row name).
type Preview = { html: string; where: string[]; tag: string; key: string; goal?: string; asked?: { text: string; when: string }; story?: { k: string; v: string }[]; storyAt?: number; proj?: string; edit?: { at: number; md: string } };
function previewOf(part: Element, row: Element | null): Preview {
  const where: string[] = [];
  const label = (row?.querySelector(".desk-x-lbl")?.textContent ?? row?.getAttribute("data-src") ?? "").replace(/[▾▸]/g, "").trim();
  if (label) where.push(label);
  const cell = part.closest("td, th");
  if (cell) {
    const tr = cell.parentElement as HTMLTableRowElement; const i = [...tr.children].indexOf(cell);
    const head = cell.closest("table")?.querySelector("thead tr")?.children[i]?.textContent?.trim();
    const first = tr.children[0] !== cell ? tr.children[0]?.textContent?.trim() : "";
    if (head) where.push(head); if (first) where.push(first);
  }
  // A whole titled row: its title goes up top, its body is the preview.
  const whole = part === row;
  const body = whole ? part.querySelector(".desk-x-sec") ?? part.querySelector(".note-body") ?? part : part;
  const copy = body.cloneNode(true) as Element;
  // A note's trail is hidden on the page and opens with the preview: the goal
  // in a box at the top left, what you asked at the top right. Full text.
  const trail = (part.closest(".ml-main") ?? part.closest(".note-card"))?.querySelector(".note-trail");
  const crumb = (k: string) => trail?.querySelector(`[data-crumb="${k}"]`);
  const goal = crumb("goal")?.getAttribute("title") ?? undefined;
  const askedEl = crumb("asked");
  const asked = askedEl ? { text: askedEl.getAttribute("title") ?? "", when: askedEl.querySelector(".note-crumb-t")?.textContent ?? "" } : undefined;
  copy.querySelectorAll("[data-pad-on], [data-pad-in], [data-pad-flash]").forEach((e) => { e.removeAttribute("data-pad-on"); e.removeAttribute("data-pad-in"); e.removeAttribute("data-pad-flash"); });
  // The ticket's key colour, read where the part sits: the preview lives outside the ticket.
  const key = getComputedStyle(part).getPropertyValue("--proj-key").trim();
  // A block (a table, a list) keeps its own tag, so it previews as itself.
  const html = whole || /^(table|ul|ol|div)$/i.test(part.tagName) ? copy.outerHTML : copy.innerHTML;
  // On a notes page, the entry opens as an editor on its whole text.
  const entry = part.closest(".ml-entry"); const src = entry?.querySelector(".note-card, .ml-cell");
  const at = Number(entry?.querySelector(".ml-n")?.textContent) || 0;
  // Only when the entry carries its text (a window from before the editor doesn't):
  // an editor that opened empty over a piece could save over it.
  const md0 = src?.getAttribute("data-md");
  const hasText = !!src && (md0 !== null && md0 !== undefined) && (md0.trim() !== "" || src.matches(".ml-cell") || !(src.textContent ?? "").trim());
  // Editing wherever a notes document is open (a ticket's notes, the standup); the Notes page across tickets is read-only.
  const edit = hasText && at && part.closest("[data-notes-doc]") ? { at, md: md0 ?? "" } : undefined;
  return { html, where, tag: part.tagName.toLowerCase(), key, goal, asked, edit };
}

// A piece of a reply as markdown for the notes: a table cell as its row's
// name, column and text; a table or list as itself; anything else as text.
const cellText = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();
function markdownOf(el: Element): string {
  const table = el.matches("table") ? el : el.querySelector(":scope > table, .md-table > table");
  if (table && !el.closest("td, th")) {
    const rows = [...table.querySelectorAll("tr")].map((tr) => [...tr.children].map((c) => cellText(c).replace(/\|/g, "\\|")));
    if (!rows.length) return "";
    const lines = rows.map((r) => `| ${r.join(" | ")} |`); lines.splice(1, 0, `| ${rows[0].map(() => "---").join(" | ")} |`);
    const before = [...el.children].filter((c) => !c.contains(table) && c !== table).map(markdownOf).filter(Boolean);
    return [...before, lines.join("\n")].join("\n\n");
  }
  if (el.matches("ul, ol")) return [...el.children].map((li, i) => `${el.matches("ol") ? `${i + 1}.` : "-"} ${cellText(li)}`).join("\n");
  if (el.matches(".desk-x-row")) { const body = el.querySelector(".desk-x-sec > div") ?? el.querySelector(".desk-x-sec"); return body ? [...body.children].map(markdownOf).filter(Boolean).join("\n\n") : cellText(el); }
  if (el.matches("td, th")) {
    const tr = el.parentElement!; const i = [...tr.children].indexOf(el);
    const head = el.closest("table")?.querySelector("thead tr")?.children[i]; const first = tr.children[0];
    const label = [first && first !== el ? cellText(first) : "", head ? cellText(head) : ""].filter(Boolean).join(" · ");
    return label ? `**${label}:** ${cellText(el)}` : cellText(el);
  }
  if (el.matches("pre")) return "```\n" + (el.textContent ?? "") + "\n```";
  // A quote: one "> " line per line of it, so it saves as a quote.
  if (el.matches("blockquote")) {
    const parts: string[] = []; let cur = "";
    el.childNodes.forEach((n) => { if (n.nodeName === "BR") { parts.push(cur); cur = ""; } else cur += n.textContent ?? ""; });
    parts.push(cur); return parts.map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean).map((x) => "> " + x).join("\n");
  }
  if (el.matches("div") && el.children.length) return [...el.children].map(markdownOf).filter(Boolean).join("\n\n");
  return cellText(el);
}

// A column of the page: the sidebar, a right-hand rail (Today's aside, the
// ticket's Last said), the ticket's desk (story and reply, marked data-pad-zone),
// or the main column. Up and Down stay in their column,
// the way a console menu moves through one list; Left and Right cross columns.
const ZONE = "[data-pad-zone], .sb, aside, .desk-said, main";
// Two boxes with the same data-pad-zone name are one column (a notes page's header and its log).
const zoneOf = (el: Element): Element | null => { const z = el.closest(ZONE); const name = z?.getAttribute("data-pad-zone"); return name ? document.querySelector(`[data-pad-zone="${name}"]`) ?? z : z; };

// Up and Down: the nearest thing that way in the same column, sideways distance
// counting double so the frame walks down a list rather than across it.
// Left and Right: inside the column first when something sits beside it (the
// Today cards' rows); otherwise the nearest column over, at the closest height.
// Nothing that way means an edge: the frame stays put.
function next(from: Element, dir: Dir, all: Element[]): Element | null {
  const a = from.getBoundingClientRect(); const ax = a.left + a.width / 2, ay = a.top + a.height / 2;
  const zone = zoneOf(from);
  const mid = (el: Element) => { const b = el.getBoundingClientRect(); return { b, x: b.left + b.width / 2, y: b.top + b.height / 2 }; };
  if (dir === "up" || dir === "down") {
    let best: Element | null = null, score = Infinity;
    for (const el of all) {
      if (el === from || zoneOf(el) !== zone) continue;
      const { b, x, y } = mid(el); const along = dir === "up" ? ay - y : y - ay;
      if (along <= 2) continue;
      // Anything directly under or over counts as straight down, however wide:
      // a paragraph sits over every cell of the table under it. Otherwise the
      // sideways distance between centres.
      const side = Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 ? 0 : Math.abs(x - ax);
      const s = along + side * 2; if (s < score) { score = s; best = el; }
    }
    return best;
  }
  const gap = (b: DOMRect) => dir === "left" ? a.left - b.right : b.left - a.right;
  // Beside it in the same column: on the same line, clearly that way.
  let best: Element | null = null, score = Infinity;
  for (const el of all) {
    if (el === from || zoneOf(el) !== zone) continue;
    const { b, y } = mid(el); const g = gap(b);
    if (g < -2 || Math.abs(y - ay) > a.height / 2) continue;
    if (g < score) { score = g; best = el; }
  }
  if (best) return best;
  // The nearest column that way, then the closest height inside it.
  // A column is measured by what is in it, not its box: main's box holds the rails too.
  let col: Element | null = null, colGap = Infinity;
  const edges = new Map<Element, { left: number; right: number }>();
  for (const el of all) { const z = zoneOf(el); if (!z || z === zone) continue; const b = el.getBoundingClientRect(); const e = edges.get(z); edges.set(z, e ? { left: Math.min(e.left, b.left), right: Math.max(e.right, b.right) } : { left: b.left, right: b.right }); }
  // A column overlapping this one counts only if it lies past this item's edge;
  // the nearest such column wins, so ◀ from the right rail reaches the desk, not the sidebar.
  for (const [z, e] of edges) { const g = gap(e as DOMRect); const side = dir === "left" ? e.right <= a.left + 2 : e.left >= a.right - 2; if (side && g >= -2 && g < colGap) { colGap = g; col = z; } }
  if (!col) return null;
  // Into a new column, land on something already in view there; only if nothing is, the nearest anywhere.
  for (const pass of [true, false]) {
    for (const el of all) { if (zoneOf(el) !== col || (pass && !inView(el))) continue; const d = Math.abs(mid(el).y - ay); if (d < score) { score = d; best = el; } }
    if (best) break;
  }
  return best;
}

// Scroll the column an element is in so the element shows, with a margin so the
// next item peeks in; smooth, and only that column moves.
function reveal(el: Element) {
  const box = scrollerOf(el); const behavior: ScrollBehavior = reduced() ? "auto" : "smooth";
  if (!box) { el.scrollIntoView({ block: "nearest", inline: "nearest", behavior }); return; }
  const b = box.getBoundingClientRect(), r = el.getBoundingClientRect(); const pad = Math.min(48, b.height / 6);
  if (r.top < b.top + pad) box.scrollBy({ top: r.top - b.top - pad, behavior });
  else if (r.bottom > b.bottom - pad) box.scrollBy({ top: Math.min(r.bottom - b.bottom + pad, r.top - b.top - pad), behavior });
}

export function Pad() {
  const router = useRouter();
  const path = usePathname();
  const on = useRef<Element | null>(null);
  const key = useRef<string>("");
  // Where the frame last stood on each page. Back returns to the page and puts
  // the frame on the thing you selected to leave it, so the frame never goes missing.
  const placeAt = useRef<Record<string, string>>((() => { try { return JSON.parse(localStorage.getItem("ops.padplace") ?? "{}"); } catch { return {}; } })());
  const savePlaces = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mark = useRef<(el: Element | null) => void>(() => {});
  // The pages visited in this window, so Back from the first one goes to Today
  // instead of out of the app.
  const trail = useRef<string[]>([]);
  // The page whose spot the frame is recording. It changes only once the new
  // page has taken over (see the page-change effect), so a click that opens a
  // ticket is never saved as where you were on the page you came from.
  const shownPath = useRef<string>(typeof location === "undefined" ? "/" : location.pathname);
  // What you just opened, by OK or a click: on the new page the frame lands on it
  // (its sidebar row stays the same row) instead of an older remembered spot.
  const chose = useRef<string>("");
  // The row the frame has stepped into, if any; the arrows stay inside it.
  const inside = useRef<Element | null>(null);
  const insideKey = useRef<string>("");
  // The open preview, if any. While it is open, Back and Select only close it.
  const [preview, setPreview] = useState<Preview | null>(null);
  // The reticle: four corner brackets in one layer over the page. They slide
  // from the last thing to the next and close in on it, so the eye follows the
  // move. One layer, so nothing inside the page's own styles has to change.
  const ret = useRef<HTMLDivElement>(null);
  const place = useCallback((el: Element | null, lock: boolean) => {
    const r0 = ret.current; if (!r0) return;
    const r = el?.isConnected ? el.getBoundingClientRect() : null;
    if (!r || r.width === 0 || r.bottom < 0 || r.top > innerHeight) { r0.style.opacity = "0"; return; }
    const g = 4;
    r0.style.opacity = "1";
    r0.style.transform = `translate(${Math.round(r.left - g)}px, ${Math.round(r.top - g)}px)`;
    r0.style.width = `${Math.round(r.width + g * 2)}px`; r0.style.height = `${Math.round(r.height + g * 2)}px`;
    if (lock) { r0.classList.remove("lock"); void r0.offsetWidth; r0.classList.add("lock"); }
    // White can't brighten a white page; on a light background the wash turns to a faint graphite shade.
    r0.classList.toggle("light", !!el && onLight(el));
    // The project colour of whatever it's on, for picking mode's tint.
    if (el) { const cs = getComputedStyle(el); const pc = cs.getPropertyValue("--proj").trim(), pk = cs.getPropertyValue("--proj-key").trim(); if (pc) r0.style.setProperty("--proj", pc); if (pk) r0.style.setProperty("--proj-key", pk); }
    // In the preview the tint is painted by the block itself (see globals.css):
    // drawn over the blurred page, the reticle's own tint showed up late.
    r0.classList.toggle("in-pv", !!el?.closest(".pad-pv"));
  }, []);
  const previewOpen = useRef(false);
  // What the open preview shows, so Note inside it adds that thing.
  const previewing = useRef<{ el: Element; row: Element | null } | null>(null);
  // "Noted" on the preview's header for a moment.
  const [pvNoted, setPvNoted] = useState(0);
  // Picking (the Multi key): OK picks or unpicks the part under the frame, and
  // Note saves every picked part as one entry, in the order picked.
  const picking = useRef(false);
  const picked = useRef<{ el: Element; row: Element }[]>([]);
  const [pickN, setPickN] = useState(-1); // -1 off; else how many are picked
  const [pickColour, setPickColour] = useState("");
  // The preview's rail diamonds: one beside each block, the one the reticle is on lit.
  const [dias, setDias] = useState<{ top: number; on: boolean }[]>([]);
  const placeDias = useCallback(() => {
    const st = document.querySelector(".pad-pv-stack.chained"); if (!st) { setDias([]); return; }
    const top0 = st.getBoundingClientRect().top - st.scrollTop;
    setDias([...st.querySelectorAll(".pad-pv-link, :scope > .pad-pv-card")].map((b) => ({ top: b.getBoundingClientRect().top - top0 + 18, on: b.hasAttribute("data-pv-on") })));
  }, []);
  // Closing folds the preview away (180ms) before it unmounts; keys go back to the page at once.
  const [closing, setClosing] = useState(false);
  // The open editor's reader, when the preview is an editable note.
  const readEdit = useRef<(() => string) | null>(null);
  const editFor = useRef<{ at: number; md: string } | null>(null);
  const setReader = useCallback((read: () => string) => { readEdit.current = read; }, []);
  const closePreview = useCallback(() => {
    // An edited note saves on the way out, whichever key closed it.
    const e = editFor.current, read = readEdit.current; editFor.current = null; readEdit.current = null;
    if (e && read) { const md = read(); if (md.trim() !== e.md.trim() && !(e.md.trim() && !md.trim())) dispatchEvent(new CustomEvent("notes:set", { detail: { at: e.at, text: md } })); }
    previewOpen.current = false; previewing.current = null; place(null, false); setClosing(true);
    setTimeout(() => { if (previewOpen.current) return; setPreview(null); setClosing(false); setPvNoted(0); requestAnimationFrame(() => place(on.current, false)); }, reduced() ? 0 : 180);
  }, [place]);
  const all = () => {
    if (insideKey.current) {
      if (!inside.current?.isConnected) inside.current = [...document.querySelectorAll(ROW)].find((r) => keyOf(r) === insideKey.current) ?? null;
      if (inside.current) { inside.current.setAttribute("data-pad-in", ""); return partsOf(inside.current).filter(visible); }
      insideKey.current = "";
    }
    return [...document.querySelectorAll(PICKABLE)].filter(visible);
  };
  useEffect(() => {
    const markEl = (el: Element | null) => {
      on.current?.removeAttribute("data-pad-on");
      on.current = el; key.current = el ? keyOf(el) : "";
      if (el) {
        el.setAttribute("data-pad-on", ""); reveal(el);
        // The spot on a ticket page is where you *rest* in its content. A sidebar row is
        // where you were going, and the stops you pass on the way out don't count: only a
        // spot you stay on for a moment (or press OK / View on) is remembered.
        const pagePath = shownPath.current, k0 = key.current;
        clearTimeout(savePlaces.current);
        if (!el.closest(".sb")) savePlaces.current = setTimeout(() => {
          if (key.current !== k0 || shownPath.current !== pagePath) return;
          placeAt.current[pagePath] = k0; try { localStorage.setItem("ops.padplace", JSON.stringify(placeAt.current)); } catch {}
        }, 1200);
      }
      place(el, true);
    };
    mark.current = markEl;
    // React re-renders replace nodes; find the same thing again by its key.
    // The frame is an attribute, not a class: React rewrites className on every
    // render that changes it, and would wipe the frame off a row it just restyled.
    const current = () => {
      if (on.current?.isConnected && visible(on.current)) return on.current;
      const els = all(); const again = els.find((el) => keyOf(el) === key.current) ?? null;
      if (again) { on.current = again; again.setAttribute("data-pad-on", ""); place(again, false); }
      return again;
    };
    // A small "Noted" tag on the reticle for a moment, so the press reads as done.
    // "Sent to standup" on the reticle for a moment.
    const sent = () => { const r0 = ret.current; if (!r0) return; r0.setAttribute("data-sent", ""); setTimeout(() => r0.removeAttribute("data-sent"), 1100); };
    const noted = (el: Element) => { const r0 = ret.current; if (!r0 || !el.isConnected) return; r0.setAttribute("data-noted", ""); setTimeout(() => r0.removeAttribute("data-noted"), 900); };
    const flash = (el: Element) => {
      const r = el.getBoundingClientRect();
      el.removeAttribute("data-pad-flash"); void (el as HTMLElement).offsetWidth;
      el.setAttribute("data-pad-flash", r.width * r.height > 60000 ? "big" : "");
      setTimeout(() => el.removeAttribute("data-pad-flash"), 300);
    };
    // A mouse click on anything that opens something flashes it the same way,
    // and the frame moves there, so the deck picks up where the mouse left off.
    const onClick = (e: MouseEvent) => {
      const el = (e.target as Element | null)?.closest?.(OPENS); if (!el || el.closest(".pad-pv")) return;
      flash(el); const pick = el.closest(PICKABLE); if (pick && !insideKey.current) { markEl(pick); chose.current = keyOf(pick); }
    };
    addEventListener("click", onClick, true);
    // A page can hand the frame something new to stand on (a note it just made).
    const onFrame = (e: Event) => { const el = (e as CustomEvent<Element>).detail; if (el?.isConnected) markEl(el); };
    addEventListener("pad:frame", onFrame);
    const openStory = (sq: Element) => {
      previewOpen.current = true; previewing.current = null; setClosing(false);
      const all = [...document.querySelectorAll(".desk-sq")];
      const at = Math.max(0, all.indexOf(sq));
      const key = getComputedStyle(sq).getPropertyValue("--proj-key").trim();
      flash(sq);
      setTimeout(() => { if (previewOpen.current) setPreview({ html: "", where: [], tag: "story", key, proj: getComputedStyle(sq).getPropertyValue("--proj").trim(), story: all.map((x) => ({ k: x.getAttribute("data-sq-label") ?? "", v: x.getAttribute("data-sq-text") ?? "" })), storyAt: at }); }, reduced() ? 0 : 260);
    };
    // A short white flash on the thing, then the preview.
    const open = (el: Element, row: Element | null) => {
      previewOpen.current = true; previewing.current = { el, row }; setClosing(false);
      // The corners leave the page with the flash and come back on the piece.
      setTimeout(() => { const r0 = ret.current; if (r0 && previewOpen.current) { r0.classList.add("riding"); r0.style.opacity = "0"; } }, reduced() ? 0 : 140);
      const r = el.getBoundingClientRect();
      el.setAttribute("data-pad-flash", r.width * r.height > 60000 ? "big" : "");
      setTimeout(() => { el.removeAttribute("data-pad-flash"); if (!previewOpen.current) return; const pv = previewOf(el, row); editFor.current = pv.edit ?? null; setPreview(pv); }, reduced() ? 0 : 260);
    };
    // Add a piece of a reply to this ticket's notes. True when something was sent.
    const addNote = (el: Element, row: Element, pressId: string) => {
      const tid = location.pathname.match(/^\/ticket\/([^/]+)\/?$/)?.[1];
      const text = el.isConnected ? markdownOf(el) : ""; if (!tid || !text) return false;
      const where = previewOf(el, row).where.join(" · ");
      const ts = document.querySelector(".desk-x .desk-x-when")?.textContent?.split(" · ")[0]?.trim() ?? "";
      // The reply this piece is from, so the app can save the trail back to your question and the goal.
      const reply = el.closest("[data-turn]")?.getAttribute("data-turn") ?? null;
      const section = (row.querySelector(".desk-x-lbl")?.textContent ?? "").replace(/[▾▸]/g, "").trim() || null;
      fetch(`/api/tickets/${tid}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "note_add", press: pressId, text, where: where || "Claude", ts, reply, section }) }).catch(() => {});
      return true;
    };
    const endPick = () => { picking.current = false; picked.current.forEach((p) => p.el.removeAttribute("data-pad-picked")); picked.current = []; ret.current?.classList.remove("picking"); setPickN(-1); };
    const togglePick = (el: Element, row: Element) => {
      const i = picked.current.findIndex((p) => p.el === el);
      if (i >= 0) { picked.current.splice(i, 1); el.removeAttribute("data-pad-picked"); }
      else { picked.current.push({ el, row }); el.setAttribute("data-pad-picked", String(picked.current.length)); }
      picked.current.forEach((p, n) => p.el.setAttribute("data-pad-picked", String(n + 1)));
      setPickN(picked.current.length); flash(el);
    };
    // Every picked part as one entry: each piece's markdown in pick order, the
    // trail from the first one's reply.
    const addPicked = (pressId: string) => {
      const live = picked.current.filter((p) => p.el.isConnected);
      const tid = location.pathname.match(/^\/ticket\/([^/]+)\/?$/)?.[1];
      if (!tid || !live.length) return false;
      // Each piece keeps its own heading (its section, or its table cell's place),
      // so one entry still reads as separate parts.
      const text = live.map((p) => { const md = markdownOf(p.el); if (!md) return ""; const w = previewOf(p.el, p.row).where.join(" · "); return w ? `**${w}**\n\n${md}` : md; }).filter(Boolean).join("\n\n");
      const first = live[0];
      const where = previewOf(first.el, first.row).where.join(" · ");
      const ts = document.querySelector(".desk-x .desk-x-when")?.textContent?.split(" · ")[0]?.trim() ?? "";
      const reply = first.el.closest("[data-turn]")?.getAttribute("data-turn") ?? null;
      const section = (first.row.querySelector(".desk-x-lbl")?.textContent ?? "").replace(/[▾▸]/g, "").trim() || null;
      fetch(`/api/tickets/${tid}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "note_add", press: pressId, text, where: where || "Claude", ts, reply, section, parts: live.length }) }).catch(() => {});
      live.forEach((p) => flash(p.el));
      return true;
    };
    const pin = () => { const el = on.current; if (!el || el.closest(".sb") || !key.current) return; placeAt.current[shownPath.current] = key.current; try { localStorage.setItem("ops.padplace", JSON.stringify(placeAt.current)); } catch {} };
    const handle = (k: string, pressId = "") => {
      if (k === "select" || k === "view") pin();
      // A note open for typing: OK saves it and closes it, before anything else can take the press.
      if (k === "select" && !previewOpen.current && document.querySelector(".ml-cell.editing")) { dispatchEvent(new CustomEvent("pad:cell-save")); return; }
      // While typing in an entry, the arrows and keys belong to the text, not the selector.
      if (document.querySelector(".ml-cell.editing") && (k === "up" || k === "down" || k === "left" || k === "right" || k === "delete" || k === "view")) return;
      // Cell above / below: on a notes page, add a note of your own next to the
      // piece the frame is on (or at the end), and open it for typing.
      if (k === "cell_above" || k === "cell_below") {
        if (previewOpen.current || !document.querySelector("[data-notes-doc]")) return;
        // The entry the frame is on, piece or cell alike, by its number on the log.
        const cur0 = current();
        const at = Number(cur0?.closest(".ml-entry")?.querySelector(".ml-n")?.textContent) || 0;
        dispatchEvent(new CustomEvent("pad:cell", { detail: { at, where: k === "cell_above" ? "above" : "below", press: pressId } }));
        return;
      }
      // Delete: on a notes page, remove the entry the selector is on (a piece or
      // your own note), then stand on the one that takes its place.
      if (k === "delete") {
        if (previewOpen.current || !document.querySelector("[data-notes-doc]")) return;
        if (document.querySelector(".ml-cell.editing")) return; // typing in a note: never delete under it
        const entry = current()?.closest(".ml-entry"); const at = Number(entry?.querySelector(".ml-n")?.textContent) || 0; if (!at) return;
        const card = entry!.querySelector(".note-card, .ml-cell"); if (card) flash(card);
        dispatchEvent(new CustomEvent("notes:delete", { detail: { at, press: pressId } }));
        setTimeout(() => { const es = [...document.querySelectorAll(".ml-log > .ml-entry")]; const next = es[Math.min(at, es.length) - 1]?.querySelector(".note-card, .ml-cell"); if (next) markEl(next); }, 450);
        return;
      }
      // To Standup: a copy of the entry under the selector (a saved piece or your own
      // note, on a ticket's notes or the Notes page) added to the bottom of today's
      // standup, headed by its ticket and title. Only from a ticket's notes; never the standup itself.
      if (k === "to_standup") {
        if (previewOpen.current || location.pathname.startsWith("/standup")) return;
        const entry = current()?.closest(".ml-entry"); const src = entry?.querySelector(".note-card, .ml-cell"); if (!entry || !src) return;
        const text = src.getAttribute("data-md") ?? ""; if (!text.trim()) return;
        const ticket = src.getAttribute("data-ticket") ?? src.closest("[data-ticket]")?.getAttribute("data-ticket") ?? location.pathname.match(/^\/ticket\/([^/]+)/)?.[1] ?? "";
        const title = entry.querySelector(".ml-chip-src")?.textContent?.trim() || "Note";
        fetch("/api/standup/notes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "note_append", press: pressId, src: `→ from ${ticket}${ticket ? " · " : ""}${title}`, text }) })
          .then((r) => r.json()).then((j) => { if (j.ok && !j.dup) { flash(src); sent(); } }).catch(() => {});
        return;
      }
      // Multi: picking on or off. Only on a ticket, where there are replies to pick from.
      if (k === "multi") {
        if (previewOpen.current) return;
        if (picking.current) { endPick(); return; }
        if (!/^\/ticket\/[^/]+\/?$/.test(location.pathname)) return;
        picking.current = true; ret.current?.classList.add("picking"); setPickColour(ret.current ? getComputedStyle(ret.current).getPropertyValue("--proj-key").trim() : ""); setPickN(0); return;
      }
      if (previewOpen.current) {
        if (editFor.current && (k === "up" || k === "down" || k === "left" || k === "right")) return;
        // Up and Down move the reticle over the preview's rows: Goal, You asked, the piece.
        if (k === "up" || k === "down") {
          const rows = [...document.querySelectorAll(".pad-pv-link, .pad-pv-stack > .pad-pv-card")];
          if (!rows.length) return;
          const at = rows.findIndex((r) => r.hasAttribute("data-pv-on"));
          const to = at < 0 ? rows.length - 1 : Math.max(0, Math.min(rows.length - 1, at + (k === "down" ? 1 : -1)));
          rows.forEach((r) => r.removeAttribute("data-pv-on")); rows[to].setAttribute("data-pv-on", "");
          reveal(rows[to]); place(rows[to], true); placeDias();
          return;
        }
        if (k === "back" || k === "select" || k === "view") closePreview();
        // Note in the preview adds what it shows and keeps it open, so you can read on.
        if (k === "note" && previewing.current?.row && addNote(previewing.current.el, previewing.current.row, pressId)) setPvNoted((n) => n + 1);
        return;
      }
      const cur = current();
      // On a story square the arrows walk the 2×2 grid first; off its edge they move on as usual.
      if ((k === "up" || k === "down" || k === "left" || k === "right") && cur?.matches(".desk-sq")) {
        const sqs = [...document.querySelectorAll(".desk-sq")]; const i = sqs.indexOf(cur); const cols = getComputedStyle(cur.parentElement!).gridTemplateColumns.split(" ").length;
        const j = k === "left" ? (i % cols ? i - 1 : -1) : k === "right" ? (i % cols < cols - 1 && i + 1 < sqs.length ? i + 1 : -1) : k === "up" ? (i - cols >= 0 ? i - cols : -1) : (i + cols < sqs.length ? i + cols : -1);
        if (j >= 0) { markEl(sqs[j]); return; }
      }
      if (k === "up" || k === "down" || k === "left" || k === "right") { const els = all(); markEl(cur ? next(cur, k, els) ?? cur : els[0] ?? null); return; }
      // Back inside a row steps out to the row; only at the top does it leave the page.
      // Notes: open this ticket's notes page, or go back to the ticket from it.
      // Does nothing off a ticket, or in a window that is minimised or behind a full-screen app.
      if (k === "notes") {
        const m = location.pathname.match(/^\/ticket\/([^/]+)(\/notes)?/); if (!m) return;
        router.push(m[2] ? `/ticket/${m[1]}` : `/ticket/${m[1]}/notes`); return;
      }
      if (k === "back" && picking.current && !insideKey.current) { endPick(); return; }
      if (k === "back" && insideKey.current) { const row = inside.current; row?.removeAttribute("data-pad-in"); inside.current = null; insideKey.current = ""; markEl(row); return; }
      if (k === "back") { chose.current = ""; if (trail.current.length > 1) router.back(); else if (location.pathname !== "/") router.push("/"); return; }
      if (k === "digest") { (document.querySelector(".desk-sv-digest") as HTMLElement | null)?.click(); return; }
      if (!cur) { markEl(all()[0] ?? null); return; }
      // Select on a row steps in, to its first part. Select on a part does nothing yet.
      if (k === "select" && picking.current && (insideKey.current || isRow(cur)) && cur.closest(".desk-x-turn.claude") && !cur.closest(".notes-read")) {
        togglePick(cur, insideKey.current ? inside.current! : cur); return;
      }
      // OK on an entry in a notes document (a ticket's notes, the standup): edit it
      // right there, a piece of Claude's as much as one of your own notes.
      if (k === "select" && !insideKey.current && cur.closest("[data-notes-doc]") && cur.matches(".note-card, .ml-cell")) {
        flash(cur);
        if (cur.matches(".ml-cell")) dispatchEvent(new CustomEvent("pad:cell-open", { detail: cur.getAttribute("data-cell") }));
        else dispatchEvent(new CustomEvent("pad:piece-open", { detail: Number(cur.getAttribute("data-n")) || 0 }));
        return;
      }
      if (k === "select" && isRow(cur) && !insideKey.current) { const parts = partsOf(cur).filter(visible); if (parts.length) { inside.current = cur; insideKey.current = keyOf(cur); cur.setAttribute("data-pad-in", ""); markEl(parts[0]); } return; }
      // Select on a part: a short white flash on it, then the preview.
      if (k === "select" && insideKey.current) { open(cur, inside.current); return; }
      // Note: add what the frame is on in a Claude reply to this ticket's notes,
      // with a flash so you see what went in. Only a reply's rows and parts.
      if (k === "note" && picking.current) {
        if (picked.current.length && addPicked(pressId)) { noted(cur); endPick(); }
        return;
      }
      if (k === "note") {
        const row = insideKey.current ? inside.current : isRow(cur) ? cur : null;
        if (row && addNote(cur, row, pressId)) { flash(cur); noted(cur); }
        return;
      }
      // View on a story square: the whole story in the preview, four blocks in
      // order on the rail, opening on the square you were on.
      if (k === "view" && cur.matches(".desk-sq")) { openStory(cur); return; }
      // View: preview whatever the frame is on, a whole row or table as much as one part.
      if (k === "view" && (insideKey.current || isRow(cur))) { open(cur, insideKey.current ? inside.current : cur); return; }
      if (k === "select" && cur.matches(".ml-cell") && !cur.matches(".editing")) { flash(cur); dispatchEvent(new CustomEvent("pad:cell-open", { detail: cur.getAttribute("data-cell") })); return; }
      if (k === "select") { flash(cur); chose.current = keyOf(cur); (cur as HTMLElement).click(); }
      if (k === "star") (cur.querySelector(".desk-star") as HTMLElement | null)?.click();
    };
    // This window's id, and telling the app when it is the one in use, so the deck
    // drives this window only. Focus, a click, or coming to the front all count.
    const win = (() => { try { const k = "ops.padwin"; let v = sessionStorage.getItem(k); if (!v) { v = `w_${Math.random().toString(36).slice(2, 10)}`; sessionStorage.setItem(k, v); } return v; } catch { return `w_${Math.random().toString(36).slice(2, 10)}`; } })();
    const here = () => { fetch("/api/pad/here", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ w: win }) }).catch(() => {}); };
    const onVis = () => { if (document.visibilityState === "visible" && document.hasFocus()) here(); };
    addEventListener("focus", here); addEventListener("pointerdown", here, true); document.addEventListener("visibilitychange", onVis);
    // The keyboard drives the same selector while this window is in front: arrows move,
    // Enter is OK, Page Up / Page Down add a note section above / below, Home (or End)
    // sends to the standup, Backspace goes back, F13 makes a note, Shift tapped on its own is View, and right
    // Ctrl tapped on its own opens the notes page. Fn never reaches a browser, so the note key is F13: the Keychron's Fn
    // can be remapped to it. Typing in a field, or a key held with Cmd, Ctrl or Option,
    // is left alone.
    const KEYMAP: Record<string, string> = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right", Enter: "select", NumpadEnter: "select", PageUp: "cell_above", PageDown: "cell_below", Backspace: "back", Home: "to_standup", End: "to_standup", F13: "note" };
    // A modifier counts only when tapped alone: pressed and let go with no key between,
    // so Shift+letter, Shift+arrow and Ctrl shortcuts keep their usual meaning.
    const TAPS: Record<string, string> = { ShiftLeft: "view", ShiftRight: "view", ControlRight: "notes" };
    let kseq = 0, tapped = "";
    const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
    const onKeyDown = (e: KeyboardEvent) => {
      tapped = TAPS[e.code] && !e.repeat ? e.code : "";
      const k = KEYMAP[e.code];
      if (!k || e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      // The reticle is the selector: whatever kept browser focus (the card Enter just
      // clicked) lets go, so Chrome's own blue focus ring never shows beside it.
      e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur?.(); here(); handle(k, `kb-${Date.now().toString(36)}-${++kseq}`);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === tapped && !typing(e.target)) { (document.activeElement as HTMLElement | null)?.blur?.(); here(); handle(TAPS[e.code], `kb-${Date.now().toString(36)}-${++kseq}`); }
      tapped = "";
    };
    addEventListener("keydown", onKeyDown); addEventListener("keyup", onKeyUp);
    // A game controller drives the same selector, read through the browser's Gamepad API
    // in its standard layout (Xbox, PlayStation, Switch Pro and 8BitDo all map to it):
    //   D-pad or left stick   move        A / Cross     OK         B / Circle   back
    //   Y / Triangle          view        X / Square    note       Start        notes page
    //   LB / RB               note section above / below          Select       to standup
    //   RT                    star
    // Held directions repeat after a short pause, like a game menu. It only acts while
    // this window is in front, so a pad in your lap never drives a window behind you.
    const PAD_BUTTONS: Record<number, string> = { 0: "select", 1: "back", 2: "note", 3: "view", 4: "cell_above", 5: "cell_below", 7: "star", 8: "to_standup", 9: "notes", 12: "up", 13: "down", 14: "left", 15: "right" };
    const held = new Map<string, number>(); let gpRaf = 0, gpOn = false;
    const press = (k: string) => { (document.activeElement as HTMLElement | null)?.blur?.(); here(); handle(k, `gp-${Date.now().toString(36)}-${++kseq}`); };
    const poll = () => {
      gpRaf = requestAnimationFrame(poll);
      if (!document.hasFocus()) { held.clear(); return; }
      const pads = navigator.getGamepads?.() ?? []; const now = performance.now(); const down = new Set<string>();
      for (const g of pads) {
        if (!g || !g.connected) continue;
        for (const [i, k] of Object.entries(PAD_BUTTONS)) if (g.buttons[+i]?.pressed) down.add(k);
        const [x = 0, y = 0] = g.axes; const dead = 0.55;
        if (Math.abs(x) > dead || Math.abs(y) > dead) down.add(Math.abs(x) > Math.abs(y) ? (x > 0 ? "right" : "left") : (y > 0 ? "down" : "up"));
      }
      for (const k of down) {
        const at = held.get(k); const dir = k === "up" || k === "down" || k === "left" || k === "right";
        if (at === undefined) { held.set(k, now + 380); press(k); }
        else if (dir && now >= at) { held.set(k, now + 110); press(k); }
      }
      for (const k of [...held.keys()]) if (!down.has(k)) held.delete(k);
    };
    // Polling starts when a pad is connected (or already is) and stops when none is left.
    const startPad = () => { if (!gpOn) { gpOn = true; poll(); } };
    const stopPad = () => { if (gpOn && !(navigator.getGamepads?.() ?? []).some((g) => g?.connected)) { gpOn = false; cancelAnimationFrame(gpRaf); held.clear(); } };
    addEventListener("gamepadconnected", startPad); addEventListener("gamepaddisconnected", stopPad);
    if ((navigator.getGamepads?.() ?? []).some((g) => g?.connected)) startPad();
    const es = new EventSource(`/api/pad/stream?w=${win}`);
    es.onopen = () => { if (document.hasFocus()) here(); };
    es.onmessage = (e) => { const [k, id] = String(e.data).split(" "); handle(k, id); };
    // Start on the first thing in the sidebar, so the first press has somewhere to stand.
    const id = setTimeout(() => { if (!current()) markEl(all()[0] ?? null); }, 0);
    // Keep the frame on after navigation re-renders the page.
    // Keep the reticle on its target as the page scrolls, resizes, or re-lays out.
    let raf = 0;
    // With a preview open, the target is the preview's lit block, or nothing until one lights.
    const follow = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => {
      if (previewOpen.current) { const lit = document.querySelector(".pad-pv [data-pv-on]"); if (lit) place(lit, false); return; }
      ret.current?.classList.add("riding"); place(on.current, false); clearTimeout(ride); ride = setTimeout(() => ret.current?.classList.remove("riding"), 120);
    }); };
    let ride: ReturnType<typeof setTimeout> | undefined;
    const mo = new MutationObserver(() => { if (key.current && !on.current?.isConnected) current(); follow(); });
    mo.observe(document.body, { childList: true, subtree: true });
    addEventListener("scroll", follow, true); addEventListener("resize", follow);
    return () => { cancelAnimationFrame(gpRaf); removeEventListener("gamepadconnected", startPad); removeEventListener("gamepaddisconnected", stopPad); removeEventListener("keydown", onKeyDown); removeEventListener("keyup", onKeyUp); removeEventListener("pad:frame", onFrame); removeEventListener("focus", here); removeEventListener("pointerdown", here, true); document.removeEventListener("visibilitychange", onVis); removeEventListener("click", onClick, true); es.close(); clearTimeout(id); mo.disconnect(); cancelAnimationFrame(raf); removeEventListener("scroll", follow, true); removeEventListener("resize", follow); };
  }, [router, closePreview, place, placeDias]);
  // On every page change, stand where this page was last left. A page that
  // loads its lines late gets a moment for them to arrive.
  useEffect(() => {
    // A new page starts at the top level, with nothing picked.
    if (picking.current) { picking.current = false; picked.current.forEach((p) => p.el.removeAttribute("data-pad-picked")); picked.current = []; ret.current?.classList.remove("picking"); requestAnimationFrame(() => setPickN(-1)); }
    inside.current?.removeAttribute("data-pad-in"); inside.current = null; insideKey.current = "";
    const t = trail.current;
    if (t.length > 1 && t[t.length - 2] === path) t.pop(); else if (t[t.length - 1] !== path) t.push(path);
    shownPath.current = path;
    // Opening a ticket from the sidebar: stand where you last were on it, or, the first
    // time, on its newest line in Last said. A card opened anywhere else is where you land.
    const fromSidebar = !!chose.current && /^\/ticket\//.test(path) && document.querySelector(`.sb [href="${chose.current}"]`) !== null;
    const want = fromSidebar ? placeAt.current[path] || "@newest" : chose.current || placeAt.current[path]; chose.current = "";
    let tries = 0;
    const find = () => {
      const els = all();
      const there = want === "@newest" ? [...document.querySelectorAll(".desk-said-feed .desk-ln")].filter(visible).at(-1) : want ? els.find((el) => keyOf(el) === want) : undefined;
      if (there) { mark.current(there); return; }
      // Last said streams in after the page, so a ticket opened from the sidebar waits
      // longer for its line to arrive.
      if (++tries < (fromSidebar ? 50 : 12)) { id = setTimeout(find, 100); return; }
      // A page seen for the first time: the frame stays on what you selected if it
      // is still here, else lands on this page's own row in the sidebar.
      const newest = fromSidebar ? [...document.querySelectorAll(".desk-said-feed .desk-ln")].filter(visible).at(-1) : undefined;
      const keep = newest ?? els.find((el) => keyOf(el) === key.current) ?? els.find((el) => el.getAttribute("href") === path);
      mark.current(keep ?? els[0] ?? null);
    };
    let id = setTimeout(find, 0);
    return () => clearTimeout(id);
  }, [path]);
  // With the preview up, the reticle starts on the piece.
  useEffect(() => {
    if (!preview) return;
    const first = requestAnimationFrame(placeDias);
    // The piece lights as soon as it starts to open, and the corners appear on it
    // where it will sit, faded in and locking on, rather than sliding over from
    // the page behind. Same for the ticket view and the notes page.
    const r0 = ret.current;
    if (r0) { r0.style.opacity = "0"; r0.classList.add("riding"); }
    // Same beat on both views: the piece lights as it opens, the corners lock on 120ms later.
    const startBlock = () => document.querySelector(preview.story ? `.pad-pv-story[data-story-at="${preview.storyAt ?? 0}"]` : ".pad-pv-stack > .pad-pv-card");
    const lit = setTimeout(() => { const card = startBlock(); if (card) { card.setAttribute("data-pv-on", ""); placeDias(); } }, 0);
    const id = setTimeout(() => {
      const card = startBlock(); if (!card) return;
      place(card, true); requestAnimationFrame(() => ret.current?.classList.remove("riding"));
    }, 120);
    return () => { clearTimeout(id); clearTimeout(lit); cancelAnimationFrame(first); };
  }, [preview, place, placeDias]);
  // Escape closes the preview too, for when the window is in front.
  useEffect(() => {
    if (!preview) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closePreview(); };
    window.addEventListener("keydown", onKey); return () => window.removeEventListener("keydown", onKey);
  }, [preview, closePreview]);
  const reticle = <><div ref={ret} className="pad-ret" aria-hidden="true"><i /><i /><i /><i /></div>
    {pickN >= 0 && <div className="pad-pick-bar" role="status" style={pickColour ? { "--proj-key": pickColour } as React.CSSProperties : undefined}><b>{pickN === 0 ? "Picking" : `${pickN} picked`}</b><i>·</i><span>OK to pick</span><i>·</i><span>Note to save</span><i>·</i><span>Multi to cancel</span></div>}</>;
  if (!preview) return reticle;
  return (<>{reticle}
    <div className={`pad-pv ${closing ? "out" : ""}`} role="dialog" aria-modal="true" aria-label="Preview" onClick={() => closePreview()}>
      <div className={`pad-pv-stack chained ${preview.goal || preview.asked || preview.story ? "ctx" : ""}`} style={{ ...(preview.key ? { "--pv-key": preview.key, "--proj-key": preview.key } : {}), ...(preview.proj ? { "--proj": preview.proj } : {}) } as React.CSSProperties} onClick={(e) => e.stopPropagation()}>
      {/* The story in order, top to bottom, joined by one rail: what the ticket is
          for, what you asked, then the piece. Each opens just after the one above. */}
      {preview.story && preview.story.map((b, i) => <div key={b.k} className="pad-pv-link pad-pv-story" data-story-at={i}><span className="mono pad-pv-link-k">{String(i + 1).padStart(2, "0")} · {b.k}</span><div className="pad-pv-link-v">{b.v ? <Scannable text={b.v} /> : "—"}</div></div>)}
      {!preview.story && (preview.goal || preview.asked) && <div className="pad-pv-chain" style={preview.key ? { "--pv-key": preview.key } as React.CSSProperties : undefined}>
        {preview.goal && <div className="pad-pv-link"><span className="mono pad-pv-link-k">Goal</span><div className="pad-pv-link-v">{preview.goal}</div></div>}
        {preview.asked && <div className="pad-pv-link"><span className="mono pad-pv-link-k">You asked<b>{preview.asked.when}</b></span><div className="pad-pv-link-v asked">&ldquo;{preview.asked.text.replace(/\[Image #\d+\]\s*/g, "").trim()}&rdquo;</div></div>}
      </div>}
      {dias.map((d, i) => <i key={i} className={`pad-pv-dia ${d.on ? "on" : ""}`} style={{ top: d.top }} />)}
      {!preview.story && <div className="pad-pv-card" style={preview.key ? { "--pv-key": preview.key } as React.CSSProperties : undefined} onClick={(e) => e.stopPropagation()}>
        <div className="pad-pv-h">
          <span className="mono pad-pv-where">{preview.where.length ? preview.where.join(" · ") : "Preview"}</span>
          {pvNoted > 0 && <span key={pvNoted} className="mono pad-pv-noted">Noted</span>}
          <span className="mono pad-pv-keys">{preview.edit ? "OK to save · Back to close" : "Note to add · Back to close"}</span>
        </div>
        {preview.edit ? <NoteEditor md={preview.edit.md} onReady={setReader} />
          : preview.tag === "pre"
          ? <pre className="mono pad-pv-body pad-pv-pre" dangerouslySetInnerHTML={{ __html: preview.html }} />
          : <div className="pad-pv-body" dangerouslySetInnerHTML={{ __html: preview.html }} />}
      </div>}
      </div>
    </div>
  </>);
}
