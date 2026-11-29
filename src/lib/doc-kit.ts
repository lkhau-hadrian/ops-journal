// The running-doc look (#124): one frame for every page added to a running doc. Where things
// stand is in the staging-test page's language (a masthead with facts, decision cards with a
// status chip, a timeline, a what's-left table, steps he can tick); each change is told the
// change digest's way (End to end, In plain words beside the diff, Before / After). A page is
// built once, when it's added, and stored whole: nothing here restyles a stored page.
// Every running doc reads as the same five chapters (docs-types.ts CHAPTERS), each with its own
// block; `outline` is the doc in that order, for the reader, its contents and the PDF.
// Pure and client-safe.
import { CHAPTERS, type BoardLine, type ChapterId, type Cleared, type DocMeta, type Section, type Standing, type Waiting } from "./docs-types.ts";

export const SUMMARY_ID = "where-things-stand";
/** "Open and next" opens on what the doc's owner said is waiting: a page of its own, kept current, never stored. */
export const WAITING_ID = "whats-waiting";
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const isChapter = (v: unknown): v is ChapterId => CHAPTERS.some((c) => c.id === v);
/** The chapter a section reads in. One filed before chapters goes by what it is: notes are notes, a report or digest is a change. */
export const chapterOf = (s: Pick<Section, "id" | "chapter" | "title" | "by">): ChapterId =>
  s.id === SUMMARY_ID ? "stand" : s.chapter ?? (s.by !== "import" && /^(notes?|meeting|triage)\b/i.test(s.title) ? "notes" : "changes");

type Doc = Pick<DocMeta, "summary" | "sections" | "created" | "project" | "standing">;
/** Chapter 1's page for a doc that hasn't saved one yet: shown from what the doc holds, stored on its next change. */
const unsaved = (m: Doc): Section => ({ id: SUMMARY_ID, title: "Where things stand", kind: "living", chapter: "stand", added: m.created, by: "mission-control", versions: [] });
/** What's waiting, as the first page of "Open and next": there once its owner has written a standing. Shown from the doc, so it has no versions. */
const waitingOf = (m: Doc): Section[] => (m.standing ? [{ id: WAITING_ID, title: "What's waiting", kind: "living", chapter: "open", added: m.standing.at, by: m.standing.by, versions: [] }] : []);

export type Chapter = { id: ChapterId; n: number; title: string; sections: Section[]; /** In a department's doc with several projects: its entries under each project's sub-heading ("" for none). */ groups: { project: string; sections: Section[] }[] };
/**
 * A doc as it reads: the five chapters, always all of them and always in order. Chapter 1 opens
 * on the summary; inside a chapter the doc's own order holds (newest first unless he turned it).
 */
export function outline(m: Doc, deleted = false): Chapter[] {
  const live = m.sections.filter((s) => deleted || !s.deleted);
  return CHAPTERS.map((c, k) => {
    const own = live.filter((s) => chapterOf(s) === c.id);
    if (c.id === "stand") own.sort((a, b) => Number(!!b.subject) - Number(!!a.subject)); // write-ups first, after the summary
    const named = m.project || c.id === "stand" ? [] : [...new Set(own.flatMap((s) => (s.project ? [s.project] : [])))];
    const groups = named.length ? [{ project: "", sections: own.filter((s) => !s.project) }, ...named.map((p) => ({ project: p, sections: own.filter((s) => s.project === p) }))].filter((g) => g.sections.length) : [];
    const sections = c.id === "stand" ? [m.summary ?? unsaved(m), ...own] : c.id === "open" ? [...waitingOf(m), ...(groups.length ? groups.flatMap((g) => g.sections) : own)] : groups.length ? groups.flatMap((g) => g.sections) : own;
    if (c.id === "open" && groups.length && m.standing) groups.unshift({ project: "", sections: waitingOf(m) });
    return { id: c.id, n: k + 1, title: c.title, sections, groups };
  });
}
/** A doc's pages in reading order: chapter by chapter, the summary first. */
export const pagesOf = (m: Doc, deleted = false): Section[] => outline(m, deleted).flatMap((c) => c.sections);

const DARK = `--ink:#e8edf3;--muted:#98a4b2;--line:#263444;--page:#0c1622;--panel:#101d2c;--hadrian:#0a2c4d;--rich:#8fc1f2;--code:#1a2736;
--ok:#6fd3a0;--ok-bg:#12301f;--warn:#f7c56b;--warn-bg:#33270d;--wait:#9cc6f3;--wait-bg:#14283d;--later:#a3a9b1;--later-bg:#1c2733;--bad:#ff9b78;--bad-bg:#3a1d14;color-scheme:dark`;

// The look (#124, calmer): one reading column on a plain ground, hairline rules instead of boxes,
// one type scale, and colour only where it says something (a status, a diff, the gold rule that
// opens a page). What matters first sits at the top; the long lists fold.
export const KIT_CSS = `:root{--hadrian:#002548;--rich:#14406f;--sky:#70b8fd;--gold:#f3a000;--ink:#0f1c2c;--muted:#5a6675;--line:#dde2e8;--page:#fbfbfa;--panel:#fff;--code:#eef1f4;
--ok:#1f7a4a;--ok-bg:#e6f3ec;--warn:#9a5b00;--warn-bg:#fdf1dc;--wait:#3b5f86;--wait-bg:#e7f0fa;--later:#6d6d6b;--later-bg:#ececea;--bad:#a3341f;--bad-bg:#fbe9e7;
--body:"DM Sans","Inter Tight",ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;--mono:"JetBrains Mono","SF Mono",ui-monospace,Menlo,Consolas,monospace;color-scheme:light}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){${DARK}}}
:root[data-theme="dark"]{${DARK}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;font-family:var(--body);font-size:16px;line-height:1.6;color:var(--ink);background:var(--page);overflow-x:hidden}
a{color:var(--rich);text-underline-offset:3px}:focus-visible{outline:2px solid var(--gold);outline-offset:2px}
h1,h2,h3{margin:0;line-height:1.2;text-wrap:balance}p{margin:0;max-width:68ch}
.eyebrow,.stop,.tag,th,section>h3,#mc-stand>h2{font:600 11px var(--mono);letter-spacing:.08em;text-transform:uppercase;color:var(--muted)}
.mono,code,pre{font-family:var(--mono);font-variant-ligatures:none}.mono,code{font-size:.88em}code{background:var(--code);padding:1px 5px;overflow-wrap:anywhere}
.mast .in,.head,main,footer{max-width:880px;margin:0 auto;padding-inline:40px}
.mast .in,.head{padding-block:36px 0;display:grid;gap:10px}.mast .in::before,.head::before{content:"";width:40px;height:3px;background:var(--gold)}
.mast h1,.head h1{font-size:30px;letter-spacing:-.015em}.head>p:not(.eyebrow){font-size:18px;line-height:1.5;max-width:62ch}
.facts{display:flex;flex-wrap:wrap;gap:2px 20px;font-size:13.5px;color:var(--muted)}.facts b{font-weight:500;margin-right:6px}
main{padding-block:30px 56px;display:grid;gap:44px}main>*,section>*,.pair>*{min-width:0}
section{display:grid;gap:14px}section>h2{font-size:20px;letter-spacing:-.01em}section>h3{margin-top:10px}.lede,.src{font-size:14.5px;color:var(--muted)}
#mc-stand p{font-size:18px;line-height:1.55;max-width:62ch}#mc-stand.unwritten{gap:6px}#mc-stand .lede{font-size:14px}[hidden]{display:none!important}
.wait{display:grid;gap:6px;margin-top:6px;padding:12px 14px;background:var(--warn-bg)}.wait h3{color:var(--warn)}.wait h3 span{margin-left:4px;font-variant-numeric:tabular-nums}
.wait ul{font-size:15px!important}.wait a{font-size:13.5px;font-weight:600}.open li>strong{font-weight:500}
#mc-stand h3{margin-top:6px}#mc-stand ul{margin:0;padding-left:18px;display:grid;gap:4px;font-size:15.5px;max-width:68ch}
#mc-stand .by{display:flex;flex-wrap:wrap;align-items:center;gap:4px 6px;font-size:13.5px;line-height:1.4;color:var(--muted);max-width:none}.stale{color:var(--warn);font-weight:600}
.why{color:var(--muted)}td.go{font-size:14px}td.go .why{display:block;font-size:13px}.none{font-size:13.5px;color:var(--muted)}
.glance,.count4{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:1px;background:var(--line);border-block:1px solid var(--line)}
.glance>div,.count4 .ask{display:grid;grid-template-columns:1fr;gap:2px;padding:14px 16px;border:0;background:var(--page)}
.glance b,.count4 b{font-size:26px;line-height:1.1;font-weight:600;letter-spacing:-.02em;font-variant-numeric:tabular-nums}.glance span,.count4 p{font-size:13px;color:var(--muted)}.glance .late b{color:var(--bad)}
.dec{display:grid;border-top:1px solid var(--line)}
.ask{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 24px;align-items:start;padding:14px 0;border-bottom:1px solid var(--line)}.ask>*{grid-column:1}
.ask h3{font-size:16px;font-weight:600}.ask p,.ask ul{margin:0;font-size:15px;color:var(--muted)}.ask ul{padding-left:18px}.ask .q{color:var(--ink);font-style:italic}.ask b{color:var(--ink)}
.ask .def{grid-column:2;grid-row:1/span 4;display:grid;justify-items:end;gap:4px;font:500 12px var(--mono);color:var(--muted);white-space:nowrap}
.chip{display:inline-flex;align-items:center;gap:6px;font:600 13px var(--body);white-space:nowrap;color:var(--later)}.chip::before{content:"";width:7px;height:7px;border-radius:50%;background:currentColor}
.c-ok{color:var(--ok)}.c-warn{color:var(--warn)}.c-wait{color:var(--wait)}.c-later{color:var(--later)}.c-bad{color:var(--bad)}
.tl,.steps,.open{list-style:none;margin:0;padding:0;border-top:1px solid var(--line)}
.tl li{display:grid;grid-template-columns:92px minmax(0,1fr);gap:16px;padding:12px 0;border-bottom:1px solid var(--line)}
.tl .d{font:500 12px var(--mono);color:var(--muted);padding-top:3px}.tl li.now .d{color:var(--ink);font-weight:700}
.tl p{font-size:15px;max-width:none}.tl a{text-decoration:none}.tl a:hover{text-decoration:underline}.tl .k,td .k{display:block;margin-top:2px;font-size:13px;color:var(--muted)}
.ledger{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:15px;min-width:520px}
th,td{text-align:left;padding:10px 18px 10px 0;border-bottom:1px solid var(--line);vertical-align:top}th{padding-block:6px}td a{text-decoration:none;font-weight:600}td a:hover{text-decoration:underline}
td.key{font:500 12.5px var(--mono);white-space:nowrap;color:var(--muted)}td.nx,td.due{font-size:14px;color:var(--muted)}td.due{white-space:nowrap;font-variant-numeric:tabular-nums}td.late{color:var(--bad);font-weight:600}
tr.grp td{font:600 11px var(--mono);letter-spacing:.08em;text-transform:uppercase;color:var(--muted);padding-top:18px}
details>summary{display:flex;align-items:center;gap:8px;padding:6px 0;font-size:14px;font-weight:600;color:var(--rich);cursor:pointer;list-style:none}details>summary::-webkit-details-marker{display:none}
details>summary::before{content:"+";width:12px;font:500 15px var(--mono)}details[open]>summary::before{content:"−"}details.more{display:grid;gap:12px}details.more[open]>summary{margin-bottom:4px}
.steps{counter-reset:step}.steps li{counter-increment:step;display:grid;grid-template-columns:24px minmax(0,1fr) auto;gap:2px 12px;padding:12px 0;border-bottom:1px solid var(--line)}
.steps li::before{content:counter(step);grid-row:span 2;font:600 13px var(--mono);color:var(--muted);padding-top:3px}.steps strong{font-weight:600}.steps p{grid-column:2;font-size:14.5px;color:var(--muted)}
.steps button{grid-column:3;grid-row:1/span 2;align-self:start;font:600 12.5px var(--body);padding:4px 12px;border:1px solid var(--line);background:none;color:var(--muted);cursor:pointer}
.steps button[aria-pressed="true"]{color:var(--ok);border-color:var(--ok)}.steps button[aria-pressed="true"]::before{content:"✓ "}.steps li.done strong{color:var(--muted)}
.flow{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));border-block:1px solid var(--line)}
.flow li{display:grid;gap:3px;align-content:start;min-width:0;padding:12px 14px 12px 0}.flow li+li{padding-left:14px;border-left:1px solid var(--line)}
.flow strong{font-size:15px;font-weight:600}.flow p{font-size:13.5px;color:var(--muted)}.flow.plan p{font-size:14.5px;color:var(--ink)}.flow li.new .stop{color:var(--ok)}
.changes{display:grid;border-top:1px solid var(--line)}.change{display:grid;gap:8px;padding:18px 0;border-bottom:1px solid var(--line)}.changes>.plain{padding:16px 0;border-bottom:1px solid var(--line)}
.change-head{display:flex;align-items:baseline;gap:12px}.change-head h3{font-size:17px;font-weight:600}.num{min-width:18px;font:600 13px var(--mono);color:var(--muted)}
.change>:not(.change-head){margin-left:30px}.split{display:grid;gap:12px}.plain{display:grid;gap:6px}.change .plain .eyebrow{display:none}
.plain p:not(.eyebrow),.plain ul{margin:0;font-size:15.5px}.plain ul{padding-left:18px;display:grid;gap:6px;max-width:72ch}
.diff{display:grid;align-content:start;overflow:hidden;background:var(--panel);border:1px solid var(--line)}.diff-head{display:flex;justify-content:space-between;gap:10px;padding:8px 14px;border-bottom:1px solid var(--line);font:12px var(--mono);color:var(--muted)}
.diff-head .file{color:var(--ink);overflow-wrap:anywhere}.diff pre{margin:0;padding:8px 0;overflow-x:auto;font:12.5px/1.65 var(--mono)}.diff pre span{display:block;padding:0 14px;white-space:pre}
.diff .add{background:var(--ok-bg)}.diff .add::before{content:"+ ";color:var(--ok)}.diff .del{background:var(--bad-bg)}.diff .del::before{content:"- ";color:var(--bad)}.diff .ctx::before{content:"  "}
.diff .note{max-width:none;padding:8px 14px;border-top:1px solid var(--line);font-size:13.5px;color:var(--muted)}
.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}.shot{margin:0;display:grid;gap:6px;align-content:start}
.shot figcaption{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;font-size:13px;color:var(--muted)}.shot img{display:block;width:100%;height:auto;border:1px solid var(--line);background:#fff}
.shot>p{max-width:none;padding-left:12px;border-left:2px solid var(--bad);font-size:14.5px}.shot.after>p{border-left-color:var(--ok)}.tag-before{color:var(--bad)}.tag-after{color:var(--ok)}
.open li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 16px;padding:12px 0;border-bottom:1px solid var(--line)}.open strong{font-weight:600}.open p{grid-column:1;font-size:14.5px;color:var(--muted)}.open .chip{grid-column:2;grid-row:1;align-self:start}
footer{padding-block:0 40px;display:flex;flex-wrap:wrap;gap:4px 20px;color:var(--muted);font-size:12.5px}
@media (max-width:760px){.mast .in,.head,main,footer{padding-inline:18px}main{gap:34px}.pair{grid-template-columns:1fr}.flow li+li{padding-left:0;border-left:0;border-top:1px solid var(--line)}
.tl li,.open li,.ask{grid-template-columns:1fr;gap:4px}.ask .def{grid-column:1;grid-row:auto;justify-items:start;grid-auto-flow:column;justify-content:start;gap:10px}.open .chip{grid-column:1;grid-row:auto;justify-self:start}
.steps li{grid-template-columns:24px minmax(0,1fr)}.steps button{grid-column:2;grid-row:auto;justify-self:start}.change>:not(.change-head){margin-left:0}
.glance,.count4{grid-template-columns:repeat(2,minmax(0,1fr))}table{min-width:0}th,td{padding-right:10px}th:nth-child(n+4),td:nth-child(n+4){display:none}}
@media print{.steps button{display:none}.change,figure,tr{break-inside:avoid}}`;

// Ticked steps: kept in the browser. In the reader the page's frame has no storage of its own,
// so it asks the reader to keep them (docs-tab.tsx); opened as a file it keeps them itself.
const TICKS = `<script>(function(){var k="mc-ticks:"+location.pathname,st={},own=true,up=parent!==window;
try{st=JSON.parse(localStorage.getItem(k)||"{}")}catch(e){own=false}
function paint(){document.querySelectorAll("[data-tick]").forEach(function(b){var on=!!st[b.getAttribute("data-tick")];b.setAttribute("aria-pressed",on?"true":"false");var li=b.closest("li");if(li)li.classList.toggle("done",on)})}
document.addEventListener("click",function(e){var b=e.target.closest&&e.target.closest("[data-tick]");if(!b)return;var id=b.getAttribute("data-tick");st[id]=!st[id];
if(own){try{localStorage.setItem(k,JSON.stringify(st))}catch(x){}}else if(up)parent.postMessage({mc:1,t:"ticks",ticks:st},"*");paint()});
addEventListener("message",function(e){var m=e.data||{};if(e.source===parent&&m.mc&&m.t==="ticks"){st=m.ticks||{};paint()}});
paint();if(!own&&up)parent.postMessage({mc:1,t:"ticks?"},"*")})();</script>`;

const FONTS = `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&family=JetBrains+Mono:wght@500;700&display=swap">`;
const shell = (title: string, inner: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>${FONTS}<style data-mc-kit>${KIT_CSS}</style></head><body>${inner}${inner.includes("data-tick") ? TICKS : ""}</body></html>`;
const factsRow = (facts: [string, string][], id = "") => `<div class="facts"${id}>${facts.map(([k, v]) => `<span><b>${esc(k)}</b>${esc(v)}</span>`).join("")}</div>`;

/**
 * A page in the look, wearing the look as it is now: its stylesheet is swapped for the current
 * one on the way out (shown, printed), so the stored page is never rewritten to restyle it.
 * Pages written before the stylesheet was marked are known by how it opens.
 */
export const withKit = (html: string) => html.replace(/<style(?: data-mc-kit)?>:root\{--hadrian:#002548;[\s\S]*?<\/style>/, () => `<style data-mc-kit>${KIT_CSS}</style>`);

export type KitPage = { title: string; eyebrow?: string; lede?: string; facts?: [string, string][]; foot?: string[]; /** The page's blocks, as HTML. */ body: string };
/** A section's page in the look: its head (eyebrow, title, lede, facts), then the blocks given. */
export function kitPage(p: KitPage): string {
  const head = `<header class="head">${p.eyebrow ? `<p class="eyebrow">${esc(p.eyebrow)}</p>` : ""}<h1>${esc(p.title)}</h1>${p.lede ? `<p>${esc(p.lede)}</p>` : ""}${p.facts?.length ? factsRow(p.facts) : ""}</header>`;
  return shell(p.title, `${head}<main>${p.body}</main>${p.foot?.length ? `<footer>${p.foot.map((f) => `<span>${esc(f)}</span>`).join("")}</footer>` : ""}`);
}

const CHIP: [RegExp, string][] = [[/^(done|merged|live)/i, "ok"], [/^(on staging|waits)/i, "warn"], [/^in (progress|review)/i, "wait"], [/^(blocked|late|failed)/i, "bad"]];
/** A status in its chip colour: Done, On staging, In progress, In review, Waits on Lannon, To do. */
export const chip = (status: string) => `<span class="chip c-${CHIP.find(([re]) => re.test(status))?.[1] ?? "later"}">${esc(status)}</span>`;

const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayOf = (iso: string, year = false) => { const d = new Date(iso); return `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}${year ? ` ${d.getFullYear()}` : ""}`; };

/** A page's one line for the timeline: its lede, else its first paragraph. */
export function lineOfHtml(html: string): string {
  const body = html.replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, " ");
  const p = /<p class="lede"[^>]*>([\s\S]*?)<\/p>/i.exec(body) ?? /<header class="head">[\s\S]*?<\/h1><p>([\s\S]*?)<\/p>/i.exec(body) ?? /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(body);
  const t = (p?.[1] ?? "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
  return t.length > 180 ? `${t.slice(0, 177).replace(/\s+\S*$/, "")}…` : t;
}

// The parts of a summary the store keeps current, rebuilt from chapters 2 to 5 whenever one
// changes. Everything else on the page is left as it is, so what Lannon or an agent wrote about
// where things stand survives every new section. It reads top down the way a leader asks:
// where are we (his words), how much is there (numbers), what needs a look (late first), and
// what was added lately; the long lists fold.
const entries = (m: DocMeta) => m.sections.filter((s) => !s.deleted);
const titleOf = (id: ChapterId) => CHAPTERS.find((c) => c.id === id)!.title;
/** A department's project doc, for the department's own summary: it lists each project and picks up a line from every entry in its doc. */
export type Kid = Pick<DocMeta, "id" | "title" | "project" | "sections" | "standing">;
const clock = (iso: string) => { const d = new Date(iso), h = d.getHours(); return `${dayOf(iso)}, ${h % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")}${h < 12 ? "am" : "pm"}`; };
const shortDay = (ymd: string) => { const d = new Date(`${ymd.slice(0, 10)}T12:00:00`); return Number.isNaN(d.getTime()) ? ymd : `${d.getDate()} ${MON[d.getMonth()]}`; };
const today = () => new Date().toLocaleDateString("en-CA");
const late = (t: BoardLine) => !!t.due && t.due.slice(0, 10) < today() && !/^(done|closed|resolved)/i.test(t.status);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const OUTLOOK = { "on track": "ok", "at risk": "warn", blocked: "bad" } as const;
const cap = (t: string) => t[0].toUpperCase() + t.slice(1);
/** How its owner says it's going, as a status word with the reason beside it. */
const outlook = (st?: Standing) => (st?.outlook ? `<span class="chip c-${OUTLOOK[st.outlook]}">${cap(st.outlook)}</span>${st.why ? ` <span class="why">${esc(st.why)}</span>` : ""}` : "");
const forLannon = (w: Waiting) => /\blannon\b/i.test(w.on);
/** Two waiting items are one when their words are (#163): what he marked done stays done however its owner's report words its case and spacing. */
export const sameWords = (a: string, b: string) => a.trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();
/** What he marked done that this item is, if any. */
export const clearedAs = (w: Pick<Waiting, "what">, cleared: Cleared[] = []) => cleared.find((c) => sameWords(c.what, w.what));
/** What its owner said is waiting, less what he marked done from Needs you. */
export const openWaiting = (m: Pick<DocMeta, "standing" | "cleared">): Waiting[] => (m.standing?.waiting ?? []).filter((w) => !clearedAs(w, m.cleared));
/** What's waiting, as the "open" list: his items first, each with who it waits on. */
export const waitingList = (items: Waiting[]) => `<ul class="open">${[...items].sort((a, b) => Number(forLannon(b)) - Number(forLannon(a))).map((w) => `<li><strong>${esc(w.what)}</strong><span class="chip c-${forLannon(w) ? "warn" : "later"}">Waits on ${esc(w.on)}</span></li>`).join("")}</ul>`;
/** "Open and next"'s first page: what the doc's owner said is waiting when they last reported, or that nothing is. */
export function waitingPage(m: Pick<DocMeta, "title" | "standing" | "cleared">): string {
  const st = m.standing, items = openWaiting(m), mine = items.filter(forLannon).length;
  const lede = !items.length ? "Nothing is waiting on anyone." : `${plural(items.length, "thing")} waiting${mine ? `, ${mine} on Lannon` : ""}.`;
  return kitPage({ title: "What's waiting", eyebrow: `${m.title} · open and next`, lede, facts: st ? [["Said by", st.by], ["When", clock(st.at)]] : [], body: items.length ? `<section>${waitingList(items)}</section>` : "" });
}
/** Under the headline on the summary: how many things wait on him, and the first three. The rest are in Open and next. */
const waitingStrip = (m: Pick<DocMeta, "standing" | "cleared">, open = false) => {
  const mine = (open ? openWaiting(m) : m.standing?.waiting ?? []).filter(forLannon);
  if (!mine.length) return "";
  return `<div class="wait" id="mc-wait"><h3>Waiting on Lannon <span>${mine.length}</span></h3><ul>${mine.slice(0, 3).map((w) => `<li>${esc(w.what)}</li>`).join("")}</ul>${mine.length > 3 ? `<a href="#s=${WAITING_ID}">${mine.length - 3} more in Open and next</a>` : ""}</div>`;
};
const WAIT = /<div class="wait" id="mc-wait">[\s\S]*?<\/div>/;
/** The summary as shown (#179): its "Waiting on Lannon" box less what he marked done, so Undo brings it back. Read time only; the stored page is never rewritten. */
export const withOpenWaiting = (html: string, m: Pick<DocMeta, "standing" | "cleared">) => html.replace(WAIT, () => waitingStrip(m, true));

/** A live picture's placeholder (#192 note §5): `<div data-mc-live="plan:<KEY>" data-rev="<r>"></div>`, or `design:<KEY>`. Stored empty; filled when served. */
export type LiveRef = { kind: string; key: string; rev: number | null };
const LIVE = /(<div\b[^>]*\bdata-mc-live="([a-z]+):([^"]+)"[^>]*>)([\s\S]*?)<\/div>/g; // what fills it never holds a <div>
const refOf = (open: string, kind: string, key: string): LiveRef => { const r = open.match(/\bdata-rev="(\d+)"/); return { kind, key: key.replace(/&amp;/g, "&").replace(/&quot;/g, '"'), rev: r ? Number(r[1]) : null }; };
/** Every live placeholder in a page, in order. */
export const liveRefs = (html: string): LiveRef[] => [...html.matchAll(LIVE)].map((m) => refOf(m[1], m[2], m[3]));
/** The page with each live placeholder filled by `fill` (null leaves it as it is); nothing outside a placeholder changes. Read time only. */
export const withLive = (html: string, fill: (r: LiveRef, i: number) => string | null) => {
  let i = 0;
  return html.replace(LIVE, (all, open: string, kind: string, key: string) => { const got = fill(refOf(open, kind, key), i++); return got == null ? all : `${open}${got}</div>`; });
};
/** The page with every live placeholder emptied, as it must be stored; `revOf` stamps data-rev with the plan's revision now. */
export const collapseLive = (html: string, revOf?: (r: LiveRef) => number | null | undefined) => html.replace(LIVE, (_all, open: string, kind: string, key: string) => {
  const rev = revOf?.(refOf(open, kind, key));
  const tag = rev == null ? open : /\bdata-rev="/.test(open) ? open.replace(/\bdata-rev="[^"]*"/, `data-rev="${rev}"`) : open.replace(/\s*>$/, ` data-rev="${rev}">`);
  return `${tag}</div>`;
});
/** The newest thing added to a doc or its projects' docs. */
const newest = (m: DocMeta, kids: Kid[]) => [...entries(m).map((s) => s.added), ...kids.flatMap((k) => k.sections.filter((s) => !s.deleted).map((s) => s.added))].sort().at(-1);
/** Under where things stand: its outlook, who wrote it and when, and a plain flag when entries have been added since. */
const byline = (m: DocMeta, kids: Kid[]) => {
  const st = m.standing;
  if (!st) return "";
  // A write-up is the doc's state kept current (gh#300), not an entry its standing falls behind.
  const since = [...entries(m), ...kids.flatMap((k) => k.sections.filter((s) => !s.deleted))].filter((s) => s.added > st.at && !s.subject).length;
  return `<p class="by" id="mc-by">${st.outlook ? `${outlook(st)} · ` : ""}${esc(st.by)}, ${clock(st.at)}${since ? ` · <span class="stale">${plural(since, "entry", "entries")} added since</span>` : ""}</p>`;
};
const table = (head: string[], rows: string[]) => `<div class="ledger"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
/** A long list shows its first few rows; the rest fold under one line saying how many. */
const folded = (head: string[], rows: string[], show: number, what: string) => rows.length <= show + 1 ? table(head, rows)
  : `${table(head, rows.slice(0, show))}<details class="more"><summary>${plural(rows.length - show, `more ${what}`)}</summary>${table(head, rows.slice(show))}</details>`;

/** Under the title: when it started, and how fresh the board's facts are. */
const facts = (m: DocMeta, kids: Kid[]) => {
  const last = newest(m, kids);
  return factsRow([["Started", dayOf(m.created, true)], ...(last ? [["Last added", dayOf(last)] as [string, string]] : []), ...(m.board ? [["Jira read", clock(m.board.at)] as [string, string]] : [])], ' id="mc-facts"');
};
/** The numbers at a glance: only the ones that are true of this doc, late in red when there is any. */
const glance = (m: DocMeta, kids: Kid[]) => {
  const b = m.board, projects = m.project ? [] : b?.projects ?? [];
  const open = b ? b.tickets.length + projects.reduce((n, p) => n + (p.open ?? 0), 0) : 0;
  const lateN = b ? [...b.tickets, ...projects].filter(late).length : 0;
  const added = entries(m).length + kids.reduce((n, k) => n + k.sections.filter((s) => !s.deleted).length, 0);
  const cells: [string, string, string?][] = [
    ...(projects.length ? [[String(projects.length), projects.length === 1 ? "project" : "projects"] as [string, string]] : []),
    ...(b ? [[String(open), open === 1 ? "open ticket" : "open tickets"] as [string, string]] : []),
    ...(lateN ? [[String(lateN), "past due", "late"] as [string, string, string]] : []),
    ...(b?.done ? [[String(b.done), "done"] as [string, string]] : []),
    [String(added), added === 1 ? "entry in this doc" : `entries${kids.length ? ", with its projects'" : " in this doc"}`],
  ];
  if (cells.length < 2) return `<div class="glance" id="mc-glance" hidden><div></div></div>`;
  return `<div class="glance" id="mc-glance">${cells.map(([n, l, c]) => `<div${c ? ` class="${c}"` : ""}><b>${n}</b><span>${esc(l)}</span></div>`).join("")}</div>`;
};
/**
 * From Jira's board: a department's projects, each a link to its own doc, then its tickets, late
 * ones first, with status, owner and due date. Facts only; nothing here is written by a model.
 * Before the board has been read, the tickets this doc's own entries name.
 */
const tickets = (m: DocMeta, kids: Kid[]) => {
  const mine = new Map<string, Section>();
  for (const s of [...entries(m)].sort((a, b) => b.added.localeCompare(a.added))) if (s.key && !mine.has(s.key)) mine.set(s.key, s);
  const projects: BoardLine[] = m.project ? [] : m.board?.projects ?? kids.map((k) => ({ key: k.project ?? k.id, title: k.title, status: "" }));
  const rows = [...(m.board?.tickets ?? [])].sort((a, b) => Number(late(b)) - Number(late(a)) || (a.due ?? "9").localeCompare(b.due ?? "9"));
  if (!projects.length && !m.board) return `<section id="mc-tickets" hidden></section>`;
  const docOf = (key: string) => kids.find((k) => k.project?.toLowerCase() === key.toLowerCase());
  const state = (t: BoardLine) => (t.status ? chip(t.status) : "");
  const due = (t: BoardLine) => `<td class="due${late(t) ? " late" : ""}">${t.due ? esc(shortDay(t.due)) : ""}</td>`;
  const key = (t: BoardLine) => `<span class="k">${esc(t.key)}${t.owner ? ` · ${esc(t.owner)}` : ""}</span>`;
  const going = (d?: Kid) => (d?.standing?.outlook ? outlook(d.standing) : `<span class="none">${d?.standing ? "No outlook given" : "Not written"}</span>`);
  const proj = projects.length ? `<h3>Projects</h3>${table(["Project", "How it's going", "Jira", "Due", "Open"], projects.map((p) => { const d = docOf(p.key); return `<tr><td>${d ? `<a href="#doc=${m.dept}/${d.id}">${esc(p.title)}</a>` : esc(p.title)}${key(p)}</td><td class="go">${going(d)}</td><td>${state(p)}</td>${due(p)}<td class="due">${p.open ?? ""}</td></tr>`; }))}` : "";
  const tick = rows.length ? `<h3>${projects.length ? "Tickets with no project" : "Open tickets"}</h3>${folded(["Ticket", "State", "Due"], rows.map((t) => { const e = mine.get(t.key); return `<tr><td>${t.title ? esc(t.title) : e ? `<a href="#s=${e.id}">${esc(e.title)}</a>` : esc(t.key)}${t.title ? key(t) : ""}</td><td>${state(t)}</td>${due(t)}</tr>`; }), 6, "ticket")}` : m.board && !projects.length ? `<p class="lede">No open tickets on the board for this.</p>` : "";
  return `<section id="mc-tickets"><h2>${m.board ? "On the board" : "Projects"}</h2>${m.board ? proj : proj.replace("<h3>Projects</h3>", "")}${tick}</section>`;
};
/** What was added, newest first: the last few show, the rest fold. A department's own doc picks up a line from each of its projects' docs too. */
const timeline = (m: DocMeta, kids: Kid[]) => {
  const all = [...entries(m).map((s) => ({ s, kid: undefined as Kid | undefined })), ...kids.flatMap((kid) => kid.sections.filter((s) => !s.deleted).map((s) => ({ s, kid })))].sort((a, b) => b.s.added.localeCompare(a.s.added));
  const li = ({ s, kid }: (typeof all)[number], k: number) => `<li class="${k === 0 ? "now" : "past"}"><span class="d">${dayOf(s.added)}</span><p><a href="${kid ? `#doc=${m.dept}/${kid.id}:${s.id}` : `#s=${s.id}`}"><b>${esc(s.title)}</b></a>${s.line && s.line.trim().toLowerCase() !== s.title.trim().toLowerCase() ? `<br>${esc(s.line)}` : ""}<span class="k">${esc([kid ? kid.title : "", titleOf(chapterOf(s)), s.project, s.key].filter(Boolean).join(" · "))}</span></p></li>`;
  const list = (rows: typeof all, from = 0) => `<ol class="tl">${rows.map((r, k) => li(r, k + from)).join("")}</ol>`;
  const body = !all.length ? `<p class="lede">Nothing has been added to this doc yet.</p>` : all.length <= 6 ? list(all) : `${list(all.slice(0, 5))}<details class="more"><summary>${plural(all.length - 5, "earlier entry", "earlier entries")}</summary>${list(all.slice(5), 5)}</details>`;
  return `<div id="mc-timeline">${body}</div>`;
};
const PART = { title: /<h1 id="mc-title">[\s\S]*?<\/h1>/, facts: /<div class="facts" id="mc-facts">[\s\S]*?<\/div>/, stand: /<section id="mc-stand"[^>]*>[\s\S]*?<\/section>/, glance: /<div class="glance" id="mc-glance"[^>]*>[\s\S]*?<\/div><\/div>/, tickets: /<section id="mc-tickets"[^>]*>[\s\S]*?<\/section>/, timeline: /<div id="mc-timeline">[\s\S]*?<\/div>(?=<\/section>)/ };
const standPart = (inner: string, unwritten = false, by = "") => `<section id="mc-stand"${unwritten ? ' class="unwritten"' : ""}><h2>Where things stand</h2>${/<\/p>/.test(inner) ? inner.replace(/<\/p>/, () => `</p>${by}`) : `${inner}${by}`}</section>`;
/** What an earlier summary said about where things stand, whichever layout it was written in. */
const standOf = (prev: string) => PART.stand.exec(prev)?.[0].replace(/^<section id="mc-stand"[^>]*><h2>[\s\S]*?<\/h2>|<\/section>$/g, "").replace(/<p class="by" id="mc-by">[\s\S]*?<\/p>/, "").replace(WAIT, "");
/** Anything he or an agent added to an earlier summary beyond its kept-current parts is carried over whole. */
const extrasOf = (prev: string) => { const main = /<main>([\s\S]*)<\/main>/.exec(prev)?.[1] ?? ""; return main.replace(PART.stand, "").replace(PART.tickets, "").replace(PART.glance, "").replace(/<section[^>]*><h2>(Timeline|Latest)<\/h2>[\s\S]*?<\/section>/, "").trim(); };

/**
 * Chapter 1's own page: the doc's name, where things stand in plain words, the numbers, what is
 * on the board, and what was added lately. Given the summary as it is now, only its kept-current
 * parts are brought up to date (and where-things-stand, when `stand` is passed). One written in
 * an earlier layout is laid out again, keeping where-things-stand and anything added to it.
 */
export function summaryPage(m: DocMeta, deptName: string, prev?: string | null, stand?: string, kids: Kid[] = []): string {
  const title = `<h1 id="mc-title">${esc(m.title)}</h1>`, line = m.id.replace(/-\d{8}-\d{4}.*$/, "");
  const kept = stand ?? (prev ? standOf(prev) : undefined);
  const unwritten = !kept || /^<p class="lede">(Not written yet|Nobody has written this yet)\./.test(kept);
  const strip = unwritten ? "" : waitingStrip(m);
  const where = standPart(unwritten ? `<p class="lede">Nobody has written this yet. Its ${m.project ? "project manager" : "director"} writes it with <code>ops doc stand ${m.dept}${line === m.dept ? "" : ` --doc ${line}`}</code>.</p>` : kept!, unwritten, unwritten ? "" : `${byline(m, kids)}${strip}`);
  // The standing section is rebuilt whole each time, so its byline ("3 entries added since") stays true.
  if (prev && Object.values(PART).every((re) => re.test(prev))) return prev.replace(PART.title, () => title).replace(PART.facts, () => facts(m, kids)).replace(PART.stand, () => where).replace(PART.glance, () => glance(m, kids)).replace(PART.tickets, () => tickets(m, kids)).replace(PART.timeline, () => timeline(m, kids));
  const extras = prev ? extrasOf(prev) : "";
  return shell(m.title, `<header class="mast"><div class="in"><p class="eyebrow">${esc(deptName)}${m.project ? ` · ${esc(m.project)}` : ""} · ${m.status === "running" ? "running doc" : "archived"}</p>${title}${facts(m, kids)}</div></header>`
    + `<main>${where}${glance(m, kids)}${tickets(m, kids)}<section><h2>Latest</h2>${timeline(m, kids)}</section>${extras}</main>`);
}

/**
 * A page as the reader shows it (#150): its lines kept to about 75 characters, and on the
 * summary the board's tables folded under "All tickets", one click to open (`open` prints it
 * open). Applied when shown or printed, never stored; `unfoldBoard` takes the fold out again when
 * he saves an edit. A page whose ink was drawn before this existed is shown as written instead
 * (docs.ts asWritten), so the ink stays on its words.
 */
export const READ_LINE = `<style data-mc-doc data-mc-read>html body :is(p,li,dd,blockquote,figcaption){max-width:min(100%,36em)!important}</style>`;
export function forReading(html: string, summary = false, open = false): string {
  const folded = !summary ? html : html.replace(/(<section id="mc-tickets"(?![^>]*hidden)[^>]*>)(<h2>[\s\S]*?<\/h2>)([\s\S]*?)(<\/section>)/, (_m, start: string, h2: string, body: string, close: string) => {
    const n = (body.match(/<tr><td/g) ?? []).length;
    return `${start}${h2}<details class="more" data-mc-fold${open ? " open" : ""}><summary>All tickets${n ? ` (${n})` : ""}</summary>${body}</details><!--/mc-fold-->${close}`;
  });
  if (/<\/head>/i.test(folded)) return folded.replace(/<\/head>/i, () => `${READ_LINE}</head>`);
  return READ_LINE + folded;
}
export const unfoldBoard = (html: string) => html.replace(/<details class="more" data-mc-fold[^>]*><summary>[\s\S]*?<\/summary>([\s\S]*?)<\/details><!--\/mc-fold-->/g, "$1");

/** Each chapter's own block: what a page added with --body must hold, and how it's written. */
export const CHAPTER_BLOCK: Record<ChapterId, { needs: string | null; block: string }> = {
  stand: { needs: null, block: `a status table, kept current (add it with --living so it is updated in place):
  <div class="panel ledger"><table><thead><tr><th>Ticket</th><th>Feature</th><th>State</th><th>Due</th><th>Next</th></tr></thead><tbody><tr><td class="key">ENTAPPS-1</td><td>…</td><td><span class="chip c-wait">In progress</span></td><td class="due">…</td><td class="nx">…</td></tr></tbody></table></div>
  numbers      <div class="count4"><div class="panel ask"><b>32</b><p>done</p></div>…</div>
  what's next  <ol class="panel tl"><li class="past|now"><span class="d">Fri 20 Nov</span><p><b>…</b> …<span class="k">ENTAPPS-1</span></p></li>…</ol>` },
  decisions: { needs: 'class="dec"', block: `one card per decision, with who decided, when, its ticket and a status chip:
  <div class="dec"><div class="panel ask"><h3>What was decided</h3><p class="q">"Their words." (who, when)</p><p>What it means.</p><div class="def">ENTAPPS-1 <span class="chip c-ok">Done</span></div></div>…</div>
  chips        c-ok Done · c-warn On staging, Waits on Lannon · c-wait In progress, In review · c-later To do · c-bad Blocked` },
  changes: { needs: 'class="change"', block: `the digest: the path end to end, then each change in plain words beside its diff, then before and after:
  <ol class="flow"><li><span class="stop">Source</span><strong>…</strong><p>…</p></li><li class="new">…a changed stop…</li></ol>
  <div class="changes"><article class="change"><div class="change-head"><span class="num">1</span><h3>…</h3></div>
  <div class="split"><div class="panel plain"><p class="eyebrow">In plain words</p><p>…</p></div>
  <div class="panel diff"><div class="diff-head"><span class="file">path (sha)</span><span>+N −N</span></div><pre><span class="ctx">…</span><span class="del">…</span><span class="add">…</span></pre><p class="note">why, in one line</p></div></div>
  <div class="pair"><figure class="shot before"><figcaption><span class="tag tag-before">Before</span>caption</figcaption><img src="data:…" alt="…"></figure>
  <figure class="shot after"><figcaption><span class="tag tag-after">After</span>caption</figcaption><img src="data:…" alt="…"></figure></div></article></div>
  (no screen to show: put a <p> in the figure instead of the <img>)
  steps        <ol class="steps"><li><strong>…</strong><p>what he should see</p><button type="button" data-tick="a-stable-id">Done</button></li>…</ol>` },
  notes: { needs: 'class="panel plain"', block: `one "In plain words" card per topic, in the speaker's words:
  <div class="changes"><div class="panel plain"><p class="eyebrow">In plain words · the topic</p><p><b>The ask or the point.</b></p><ul><li>…</li></ul></div>…</div>
  a plan       <p class="eyebrow">End to end</p><ol class="flow plan"><li><span class="stop">Step 1</span><p>…</p></li>…</ol>` },
  open: { needs: 'class="panel open"', block: `a list of what is waiting, each with who it waits on:
  <ul class="panel open"><li><strong>The question, risk or next thing</strong><span class="chip c-warn">Waits on Lannon</span><p>What is needed, and by when.</p></li>…</ul>` },
};
/** How a page is written so it reads fast: said once, before the blocks. */
const HOW = `Write it for someone with two minutes who has to know where this stands.
  - --lede is the answer: what is true now, in one or two sentences. Write it so it stands alone.
  - --fact is for what dates it and where it lives (When, Where, PRs). Four at most.
  - One <h2> per question the reader has. Under it, the fewest blocks that answer it.
  - A status is one word in a chip (Done, In progress, Waits on Lannon), never a sentence.
  - Numbers: up to four in one count4 strip, each with what it counts. No number without its unit.
  - Depth folds: <details class="more"><summary>The 14 tickets</summary>…</details> for a long table, a full diff, raw notes.
  - No block twice. A decision listed under Decisions isn't repeated as a card under What changed.`;
/** What `ops doc kit [chapter]` prints. */
/** What `ops doc kit [chapter]` prints. */
export const kitHelp = (only?: ChapterId) => `A running-doc page: ops doc append <dept> --chapter <chapter> --title "…" --lede "…" --body <file>. The body is blocks, each in a <section> with an <h2>.\n\n${HOW}\n`
  + CHAPTERS.filter((c) => !only || c.id === only).map((c, k) => `\n${only ? "" : `${k + 1}. `}${c.title} (--chapter ${c.id}): ${CHAPTER_BLOCK[c.id].block}`).join("\n");
