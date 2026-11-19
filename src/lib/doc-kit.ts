// The running-doc look (#124): one frame for every page added to a running doc. Where things
// stand is in the staging-test page's language (a masthead with facts, decision cards with a
// status chip, a timeline, a what's-left table, steps he can tick); each change is told the
// change digest's way (End to end, In plain words beside the diff, Before / After). A page is
// built once, when it's added, and stored whole: nothing here restyles a stored page.
// Every running doc reads as the same five chapters (docs-types.ts CHAPTERS), each with its own
// block; `outline` is the doc in that order, for the reader, its contents and the PDF.
// Pure and client-safe.
import { CHAPTERS, type BoardLine, type ChapterId, type DocMeta, type Section } from "./docs-types.ts";

export const SUMMARY_ID = "where-things-stand";
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const isChapter = (v: unknown): v is ChapterId => CHAPTERS.some((c) => c.id === v);
/** The chapter a section reads in. One filed before chapters goes by what it is: notes are notes, a report or digest is a change. */
export const chapterOf = (s: Pick<Section, "id" | "chapter" | "title" | "by">): ChapterId =>
  s.id === SUMMARY_ID ? "stand" : s.chapter ?? (s.by !== "import" && /^(notes?|meeting|triage)\b/i.test(s.title) ? "notes" : "changes");

type Doc = Pick<DocMeta, "summary" | "sections" | "created" | "project">;
/** Chapter 1's page for a doc that hasn't saved one yet: shown from what the doc holds, stored on its next change. */
const unsaved = (m: Doc): Section => ({ id: SUMMARY_ID, title: "Where things stand", kind: "living", chapter: "stand", added: m.created, by: "mission-control", versions: [] });

export type Chapter = { id: ChapterId; n: number; title: string; sections: Section[]; /** In a department's doc with several projects: its entries under each project's sub-heading ("" for none). */ groups: { project: string; sections: Section[] }[] };
/**
 * A doc as it reads: the five chapters, always all of them and always in order. Chapter 1 opens
 * on the summary; inside a chapter the doc's own order holds (newest first unless he turned it).
 */
export function outline(m: Doc, deleted = false): Chapter[] {
  const live = m.sections.filter((s) => deleted || !s.deleted);
  return CHAPTERS.map((c, k) => {
    const own = live.filter((s) => chapterOf(s) === c.id);
    const named = m.project || c.id === "stand" ? [] : [...new Set(own.flatMap((s) => (s.project ? [s.project] : [])))];
    const groups = named.length ? [{ project: "", sections: own.filter((s) => !s.project) }, ...named.map((p) => ({ project: p, sections: own.filter((s) => s.project === p) }))].filter((g) => g.sections.length) : [];
    const sections = c.id === "stand" ? [m.summary ?? unsaved(m), ...own] : groups.length ? groups.flatMap((g) => g.sections) : own;
    return { id: c.id, n: k + 1, title: c.title, sections, groups };
  });
}
/** A doc's pages in reading order: chapter by chapter, the summary first. */
export const pagesOf = (m: Doc, deleted = false): Section[] => outline(m, deleted).flatMap((c) => c.sections);

const DARK = `--ink:#eef2f6;--muted:#9aa6b2;--line:#2c3a4a;--page:#0b1622;--panel:#122233;--grid:rgba(112,184,253,.06);--hadrian:#0a2c4d;--rich:#7fb8f0;--code:#1c2733;
--ok:#6fd3a0;--ok-bg:#12301f;--warn:#f7c56b;--warn-bg:#33270d;--wait:#9cc6f3;--wait-bg:#14283d;--later:#a3a3a0;--later-bg:#1c2733;--bad:#ff9b78;--bad-bg:#3a1d14;color-scheme:dark`;

export const KIT_CSS = `:root{--hadrian:#002548;--rich:#14406f;--sky:#70b8fd;--gold:#f3a000;--ink:#111;--muted:#676765;--line:#c8c8c8;--page:#f3f3f3;--panel:#fff;--grid:rgba(0,37,72,.06);--code:#ececea;
--ok:#1f7a4a;--ok-bg:#e6f3ec;--warn:#9a5b00;--warn-bg:#fdf1dc;--wait:#3b5f86;--wait-bg:#e7f0fa;--later:#6d6d6b;--later-bg:#ececea;--bad:#a3341f;--bad-bg:#fbe9e7;
--body:"DM Sans","Inter Tight",ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;--mono:"JetBrains Mono","SF Mono",ui-monospace,Menlo,Consolas,monospace;color-scheme:light}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){${DARK}}}
:root[data-theme="dark"]{${DARK}}
*{box-sizing:border-box}html{-webkit-text-size-adjust:100%}
body{margin:0;font-family:var(--body);font-size:16px;line-height:1.55;color:var(--ink);overflow-x:hidden;background:linear-gradient(var(--grid) 1px,transparent 1px) 0 0/32px 32px,linear-gradient(90deg,var(--grid) 1px,transparent 1px) 0 0/32px 32px,var(--page)}
a{color:var(--rich);text-underline-offset:3px}:focus-visible{outline:3px solid var(--gold);outline-offset:2px}
h1,h2,h3{margin:0;line-height:1.15;text-wrap:balance}p{margin:0;max-width:68ch}
.eyebrow,.tag,.stop,th,.tl .d,.facts b{font-family:var(--mono);font-size:11px;font-weight:700;letter-spacing:.1em;text-transform:uppercase}
.eyebrow{color:var(--rich)}.mono,code,pre{font-family:var(--mono);font-variant-ligatures:none}.mono,code{font-size:.88em}code{background:var(--code);padding:1px 5px;overflow-wrap:anywhere}
.mast{background:var(--hadrian);color:#fff;border-bottom:3px solid var(--gold)}
.mast .in,.head,main,footer{max-width:1120px;margin:0 auto;padding-inline:24px}
.mast .in{padding-block:28px 26px;display:grid;gap:16px}
.brand{display:flex;align-items:center;gap:10px;font-weight:700;letter-spacing:.02em}.brand i{width:14px;height:14px;background:var(--gold);transform:rotate(45deg)}
.mast h1{font-size:clamp(28px,4vw,44px);letter-spacing:-.01em}.mast p{color:#c9d8ea;font-size:17px}
.facts{display:flex;flex-wrap:wrap;gap:8px 24px;font-size:14px;color:#c9d8ea}.facts b{color:var(--sky);margin-right:8px}
.head{padding-block:30px 0;display:grid;gap:12px}.head::before{content:"";width:56px;height:3px;background:var(--gold)}
.head h1{font-size:clamp(26px,3.6vw,38px);letter-spacing:-.01em}.head>p:not(.eyebrow){font-size:17px;color:var(--muted)}
.head .facts{color:var(--ink);padding-top:12px;border-top:1px solid var(--line)}.head .facts b{color:var(--rich)}
main{padding-block:30px 52px;display:grid;gap:40px}main>*,section>*,.split>*,.pair>*{min-width:0}
section{display:grid;gap:14px}section>h2{font-size:24px}section>h3{font-size:16px;margin-top:6px}.lede{color:var(--muted)}
.panel{background:var(--panel);border:1px solid var(--line)}
.dec{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:14px}
.ask{padding:16px 18px;display:grid;gap:8px;align-content:start}.ask h3{font-size:16px}.ask p{font-size:15px;color:var(--muted)}.ask .q{color:var(--ink);font-style:italic}
.ask ul{margin:0;padding-left:18px;display:grid;gap:5px;font-size:15px;color:var(--muted)}.ask b{color:var(--ink)}
.def{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;font-size:14px;background:var(--page);padding:8px 10px;border-left:3px solid var(--gold)}
.chip{display:inline-block;font-size:12px;font-weight:600;padding:2px 9px;white-space:nowrap}
.c-ok{color:var(--ok);background:var(--ok-bg)}.c-warn{color:var(--warn);background:var(--warn-bg)}.c-wait{color:var(--wait);background:var(--wait-bg)}.c-later{color:var(--later);background:var(--later-bg)}.c-bad{color:var(--bad);background:var(--bad-bg)}
.count4{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}.count4 b{font-size:28px;line-height:1;font-variant-numeric:tabular-nums}
.tl{list-style:none;margin:0;padding:0}.tl li{display:grid;grid-template-columns:112px minmax(0,1fr);gap:14px;padding:12px 16px;border-bottom:1px solid var(--line)}.tl li:last-child{border-bottom:0}
.tl .d{color:var(--rich);padding-top:4px}.tl li.past .d{color:var(--ok)}.tl li.now{background:var(--page)}.tl li.now .d{color:var(--warn)}
.tl p{font-size:15px}.tl .k{display:block;margin-top:4px;font-size:13px;color:var(--muted)}
.ledger{overflow-x:auto}table{width:100%;border-collapse:collapse;font-size:15px;min-width:640px}
th,td{text-align:left;padding:10px 14px;border-bottom:1px solid var(--line);vertical-align:top}th{color:var(--muted)}tr:last-child td{border-bottom:0}
td.key{font-family:var(--mono);font-size:13px;white-space:nowrap;color:var(--muted)}td.nx,td.due{font-size:14px;color:var(--muted)}td.due{white-space:nowrap}
tr.grp td{background:var(--page);font:700 11px var(--mono);letter-spacing:.1em;text-transform:uppercase;color:var(--rich)}
.steps{list-style:none;margin:0;padding:0;display:grid;gap:10px;counter-reset:step}
.steps li{counter-increment:step;display:grid;grid-template-columns:32px minmax(0,1fr) auto;gap:4px 14px;padding:14px 16px;background:var(--panel);border:1px solid var(--line);border-top:3px solid var(--sky)}
.steps li::before{content:counter(step);grid-row:span 2;width:30px;height:30px;border-radius:50%;display:grid;place-items:center;background:var(--sky);color:#002548;font:700 13px var(--mono)}
.steps strong{font-weight:600}.steps p{grid-column:2;font-size:15px;color:var(--muted)}
.steps button{grid-column:3;grid-row:1/span 2;align-self:start;font:600 13px var(--body);padding:5px 12px;border:1px solid var(--line);background:var(--panel);color:var(--ink);cursor:pointer}
.steps button[aria-pressed="true"]{background:var(--ok-bg);color:var(--ok);border-color:var(--ok)}.steps li.done{border-top-color:var(--ok)}.steps li.done::before{background:var(--ok);color:#fff}
.flow{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));background:var(--panel);border:1px solid var(--line)}
.flow li{padding:14px 16px;display:grid;gap:4px;align-content:start;min-width:0;border-top:3px solid transparent}.flow li+li{border-left:1px solid var(--line)}
.flow .stop{color:var(--muted)}.flow p{font-size:14px;color:var(--muted)}.flow.plan p{font-size:14.5px;color:var(--ink)}.flow li.new{background:var(--ok-bg);border-top-color:var(--ok)}.flow li.new .stop{color:var(--ok)}
.changes{display:grid;gap:44px}.change{display:grid;gap:14px}.change-head{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.change-head h3{font-size:20px}
.num{width:28px;height:28px;border-radius:50%;display:inline-grid;place-items:center;flex:none;background:var(--hadrian);color:#fff;font:700 13px var(--mono)}
.split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.15fr);gap:14px}
.plain{padding:16px 18px;display:grid;gap:8px;align-content:start;border-left:4px solid var(--gold)}.plain p:not(.eyebrow){font-size:15.5px}
.plain ul{margin:0;padding-left:18px;display:grid;gap:8px;font-size:15px;max-width:80ch}
.diff{overflow:hidden;display:grid;align-content:start}.diff-head{display:flex;justify-content:space-between;gap:10px;padding:9px 14px;border-bottom:1px solid var(--line);font:12px var(--mono);color:var(--muted)}
.diff-head .file{color:var(--ink);overflow-wrap:anywhere}.diff pre{margin:0;padding:8px 0;overflow-x:auto;font:12.5px/1.65 var(--mono);font-variant-ligatures:none}.diff pre span{display:block;padding:0 14px;white-space:pre}
.diff .add{background:var(--ok-bg)}.diff .add::before{content:"+ ";color:var(--ok)}.diff .del{background:var(--bad-bg)}.diff .del::before{content:"- ";color:var(--bad)}.diff .ctx::before{content:"  "}
.diff .note{max-width:none;padding:9px 14px;border-top:1px solid var(--line);font-size:13.5px;color:var(--muted)}
.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}.shot{margin:0;display:grid;gap:8px;align-content:start}
.shot figcaption{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;font-size:13.5px;color:var(--muted)}.shot img{display:block;width:100%;height:auto;border:1px solid var(--line);background:#fff}
.shot>p{max-width:none;padding:12px 14px;background:var(--panel);border:1px solid var(--line);border-left:4px solid var(--bad);font-size:15px}
.shot.after>p{border-left-color:var(--ok)}.shot.after img{border-color:var(--ok);box-shadow:0 0 0 3px var(--ok-bg)}
.open{list-style:none;margin:0;padding:0}.open li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 16px;padding:12px 16px;border-bottom:1px solid var(--line)}.open li:last-child{border-bottom:0}
.open strong{font-weight:600}.open p{grid-column:1;font-size:15px;color:var(--muted)}.open .chip{grid-column:2;grid-row:1;align-self:start}
.tag{padding:3px 8px}.tag-before{color:var(--bad);background:var(--bad-bg)}.tag-after{color:var(--ok);background:var(--ok-bg)}
footer{padding-block:0 36px;display:flex;flex-wrap:wrap;gap:6px 24px;color:var(--muted);font-size:13px}
@media (max-width:760px){.mast .in,.head,main,footer{padding-inline:16px}main{gap:32px}.split,.pair{grid-template-columns:1fr}.flow li+li{border-left:0;border-top:1px solid var(--line)}
.tl li,.open li{grid-template-columns:1fr;gap:4px}.open .chip{grid-column:1;grid-row:auto;justify-self:start}.steps li{grid-template-columns:32px minmax(0,1fr)}.steps button{grid-column:2;grid-row:auto;justify-self:start}}
@media print{body{background:#fff}.steps button{display:none}.change,.panel,figure{break-inside:avoid}}`;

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
const shell = (title: string, inner: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>${FONTS}<style>${KIT_CSS}</style></head><body>${inner}${inner.includes("data-tick") ? TICKS : ""}</body></html>`;
const factsRow = (facts: [string, string][], id = "") => `<div class="facts"${id}>${facts.map(([k, v]) => `<span><b>${esc(k)}</b>${esc(v)}</span>`).join("")}</div>`;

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
// where things stand survives every new section.
const entries = (m: DocMeta) => m.sections.filter((s) => !s.deleted);
const titleOf = (id: ChapterId) => CHAPTERS.find((c) => c.id === id)!.title;
const facts = (m: DocMeta, kids: Kid[]) => { const live = entries(m), last = live.map((s) => s.added).sort().at(-1); return factsRow([["Started", dayOf(m.created, true)], ...(kids.length ? [["Projects", String(kids.length)] as [string, string]] : []), ["Sections", String(live.length)], ...(last ? [["Last added", dayOf(last)] as [string, string]] : [])], ' id="mc-facts"'); };
/** A department's project doc, for the department's own summary: it lists each project and picks up a line from every entry in its doc. */
export type Kid = Pick<DocMeta, "id" | "title" | "project" | "sections">;
const clock = (iso: string) => { const d = new Date(iso), h = d.getHours(); return `${dayOf(iso)}, ${h % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")}${h < 12 ? "am" : "pm"}`; };
const table = (head: string[], rows: string[]) => `<div class="panel ledger"><table><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
/**
 * The status table: a department's projects, each with a link to its own doc, then every ticket,
 * with Jira's status, owner and due date when the board has been read (m.board), and the newest
 * entry this doc holds on it. Nothing here is written by a model.
 */
const tickets = (m: DocMeta, kids: Kid[]) => {
  const mine = new Map<string, Section>();
  for (const s of [...entries(m)].sort((a, b) => b.added.localeCompare(a.added))) if (s.key && !mine.has(s.key)) mine.set(s.key, s);
  const projects: BoardLine[] = m.project ? [] : m.board?.projects ?? kids.map((k) => ({ key: k.project ?? k.id, title: k.title, status: "" }));
  // With the board read, the tickets are the board's; before that, the ones this doc's own entries name.
  const rows: BoardLine[] = m.board?.tickets ?? [...mine.keys()].map((key) => ({ key, title: "", status: "" }));
  if (!projects.length && !rows.length && !m.board) return `<section id="mc-tickets" hidden></section>`;
  const docOf = (key: string) => kids.find((k) => k.project?.toLowerCase() === key.toLowerCase());
  const state = (t: { status: string }) => (t.status ? chip(t.status) : "");
  const proj = projects.length ? `<h3>Projects</h3>${table(["Project", "What", "State", "Due", "Open", "Its doc"], projects.map((p) => { const d = docOf(p.key); return `<tr><td class="key">${esc(p.key)}</td><td>${esc(p.title)}</td><td>${state(p)}</td><td class="due">${esc(p.due ?? "")}</td><td class="due">${p.open ?? ""}</td><td class="nx">${d ? `<a href="#doc=${m.dept}/${d.id}">Open its doc</a>` : "No doc yet"}</td></tr>`; }))}` : "";
  const tick = rows.length ? `${projects.length ? `<h3>Tickets with no project</h3>` : ""}${table(["Ticket", "What", "State", "Owner", "Due", "Newest entry here"], rows.map((t) => { const e = mine.get(t.key); return `<tr><td class="key">${esc(t.key)}</td><td>${esc(t.title)}</td><td>${state(t)}</td><td class="nx">${esc(t.owner ?? "")}</td><td class="due">${esc(t.due ?? "")}</td><td class="nx">${e ? `<a href="#s=${e.id}">${esc(e.title)}</a>` : ""}</td></tr>`; }))}` : m.board && !projects.length ? `<p>No tickets on the board for this.</p>` : "";
  return `<section id="mc-tickets"><h2>${m.board ? "From the board" : "Every project and ticket"}</h2><p class="lede">${m.board ? `Jira, as it stood ${clock(m.board.at)}. <code>ops doc board</code> reads it again.${m.board.done ? ` ${m.board.done} done ticket${m.board.done === 1 ? " isn't" : "s aren't"} listed.` : ""}` : "The newest entry on each. A title opens it."}</p>${proj}${tick}</section>`;
};
/** Every section, in the order things happened (the chapters themselves read newest first). A department's own doc picks up a line from each of its projects' docs too. */
const timeline = (m: DocMeta, kids: Kid[]) => {
  const all = [...entries(m).map((s) => ({ s, kid: undefined as Kid | undefined })), ...kids.flatMap((kid) => kid.sections.filter((s) => !s.deleted).map((s) => ({ s, kid })))].sort((a, b) => a.s.added.localeCompare(b.s.added));
  const li = ({ s, kid }: (typeof all)[number], k: number) => `<li class="${k === all.length - 1 ? "now" : "past"}"><span class="d">${dayOf(s.added)}</span><p><a href="${kid ? `#doc=${m.dept}/${kid.id}:${s.id}` : `#s=${s.id}`}"><b>${esc(s.title)}</b></a>${s.line ? `<br>${esc(s.line)}` : ""}<span class="k">${esc([kid ? `In ${kid.title}` : "", titleOf(chapterOf(s)), s.project, s.key, s.by, s.versions.length > 1 ? `${s.versions.length} versions` : ""].filter(Boolean).join(" · "))}</span></p></li>`;
  return `<ol class="panel tl" id="mc-timeline">${all.length ? all.map(li).join("") : `<li><span class="d">Not yet</span><p>Nothing has been added to this doc.</p></li>`}</ol>`;
};
const PART = { title: /<h1 id="mc-title">[\s\S]*?<\/h1>/, facts: /<div class="facts" id="mc-facts">[\s\S]*?<\/div>/, stand: /<section id="mc-stand">[\s\S]*?<\/section>/, tickets: /<section id="mc-tickets"[^>]*>[\s\S]*?<\/section>/, timeline: /<ol class="panel tl" id="mc-timeline">[\s\S]*?<\/ol>/ };
const standPart = (inner: string) => `<section id="mc-stand"><h2>Where things stand</h2>${inner}</section>`;

/**
 * Chapter 1's own page: the doc's masthead, where things stand, every project and ticket, and
 * the timeline. Given the summary as it is now, only its title, facts, tickets and timeline are
 * brought up to date (and where-things-stand, when `stand` is passed); with none, or one whose
 * parts were edited away, the page is built fresh.
 */
export function summaryPage(m: DocMeta, deptName: string, prev?: string | null, stand?: string, kids: Kid[] = []): string {
  const title = `<h1 id="mc-title">${esc(m.title)}</h1>`, line = m.id.replace(/-\d{8}-\d{4}.*$/, "");
  const kept = stand ?? (prev && PART.stand.exec(prev)?.[0].replace(/^<section id="mc-stand"><h2>[\s\S]*?<\/h2>|<\/section>$/g, ""));
  const where = standPart(kept || `<p class="lede">Not written yet. <code>ops doc stand ${m.dept}${line === m.dept ? "" : ` --doc ${line}`} --text "…"</code> puts it here.</p>`);
  if (prev && Object.values(PART).every((re) => re.test(prev))) return prev.replace(PART.title, () => title).replace(PART.facts, () => facts(m, kids)).replace(PART.stand, () => where).replace(PART.tickets, () => tickets(m, kids)).replace(PART.timeline, () => timeline(m, kids));
  return shell(m.title, `<header class="mast"><div class="in"><div class="brand"><i aria-hidden="true"></i> ${esc(deptName)}${m.project ? ` · ${esc(m.project)}` : ""} · ${m.status === "running" ? "running doc" : "archived"}</div>${title}${facts(m, kids)}</div></header>`
    + `<main>${where}${tickets(m, kids)}<section><h2>Timeline</h2><p class="lede">Everything added, in the order it happened. A title opens it.</p>${timeline(m, kids)}</section></main>`);
}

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
/** What `ops doc kit [chapter]` prints. */
export const kitHelp = (only?: ChapterId) => `A running-doc page: ops doc append <dept> --chapter <chapter> --title "…" --body <file>. The body is blocks, each in a <section> with an <h2>.\n`
  + CHAPTERS.filter((c) => !only || c.id === only).map((c, k) => `\n${only ? "" : `${k + 1}. `}${c.title} (--chapter ${c.id}): ${CHAPTER_BLOCK[c.id].block}`).join("\n");
