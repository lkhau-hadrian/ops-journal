// A sub-task's delivery report: what "done" looks like. The worker writes the facts (what
// it changed, why, how it proved it, screenshots); Mission Control renders them into one
// page with one design, so every report reads the same and none depends on an agent's
// taste. Self-contained HTML, no external assets: screenshots sit next to it and open
// offline. Stored at ~/.ops/reports/<SUB-TASK>/<report-id>/index.html. Server only.
import fs from "node:fs";
import path from "node:path";
import { writeJson } from "./atomic.ts";
import { OPS_HOME } from "./store.ts";

export type Shot = { file: string; caption: string }; // file: a PNG/JPG the worker saved, relative to the report's input folder
export type Check = { name: string; result: string; passed: boolean }; // "Unit tests" · "295 passed" · true
export type ReportInput = {
  title: string; // plain words: "Search waits for 3 characters"
  outcome: "shipped" | "already-done" | "partial" | "blocked";
  summary: string; // two or three sentences a non-engineer understands
  why?: string; // the problem it solves, from the sub-task
  changes?: { what: string; where?: string }[]; // what changed, in plain words; where = file or area
  checks?: Check[];
  shots?: Shot[];
  before_after?: { before: Shot; after: Shot; caption?: string }[];
  notes?: string[]; // anything the reviewer or Lannon should know: limits, follow-ups
  next?: string; // what the worker thinks comes next, if anything
};
export type ReportMeta = {
  key: string; // the parent ticket, ENTAPPS-99
  subtask: string; // ENTAPPS-143
  subtaskTitle: string;
  agent: string; // Agent 1
  branch: string;
  commits: { sha: string; subject: string }[];
  diffstat?: string;
  at: string;
  review?: { by: string; verdict: "approve" | "changes"; notes: string };
  manager?: { ready: boolean; why: string; evidence: string[] };
  // How the worker got there: its conversation, so the report carries the story, not just the result.
  conversation?: { turns: { role: "you" | "agent"; text: string; ts: string }[]; link?: string };
};

export const REPORTS = path.join(OPS_HOME, "reports");

/** A sub-task's reports, and the id of one saying it's done (shipped or already done), or null: what Done waits on. */
export function doneReportOf(sub: string, dir = REPORTS): { ids: string[]; done: string | null } {
  const d = path.join(dir, sub);
  const ids = fs.existsSync(d) ? fs.readdirSync(d).filter((id) => fs.existsSync(path.join(d, id, "report.json"))) : [];
  const done = ids.find((id) => { try { return ["shipped", "already-done"].includes(JSON.parse(fs.readFileSync(path.join(d, id, "report.json"), "utf8")).input.outcome); } catch { return false; } });
  return { ids, done: done ?? null };
}
const OUTCOME: Record<ReportInput["outcome"], { label: string; tone: string }> = {
  shipped: { label: "Done", tone: "ok" },
  "already-done": { label: "Already done", tone: "ok" },
  partial: { label: "Partly done", tone: "warn" },
  blocked: { label: "Blocked", tone: "bad" },
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// **bold** and `code`, nothing else: the worker's text stays text.
const inline = (s: string) => esc(s).replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>");

/** Check a worker's report before rendering: what's missing, in words it can act on. */
// What a real screenshot looks like on disk: a PNG or JPEG with a few KB in it. A file that
// isn't one (an empty touch, a text file named .png) is refused, so a report can't pass on
// placeholders.
const PNG = [0x89, 0x50, 0x4e, 0x47], JPG = [0xff, 0xd8, 0xff];
const MIN_SHOT_BYTES = 2_000;
function imageProblem(file: string): string | null {
  if (!fs.existsSync(file)) return "not found";
  const buf = fs.readFileSync(file);
  const is = (sig: number[]) => sig.every((b, i) => buf[i] === b);
  if (!is(PNG) && !is(JPG)) return "isn't a PNG or JPEG";
  if (buf.length < MIN_SHOT_BYTES) return `is only ${buf.length} bytes: capture the real page`;
  return null;
}

/**
 * Check a worker's report before rendering: what's missing, in words it can act on.
 * Screenshots are required on every report, like a well-made PR: a shipped change shows a
 * before and an after; a report with nothing to change ("already done", "blocked", "partly
 * done") shows the current state, so the reader sees for themselves.
 */
export function validateReport(r: unknown, dir: string): string[] {
  const p: string[] = [];
  const x = r as Partial<ReportInput>;
  if (!x || typeof x !== "object") return ["the report must be a JSON object"];
  if (!x.title?.trim()) p.push("title is missing");
  if (!x.outcome || !(x.outcome in OUTCOME)) p.push(`outcome must be one of ${Object.keys(OUTCOME).join(", ")}`);
  if (!x.summary?.trim()) p.push("summary is missing");
  if (x.outcome === "shipped" && !(x.checks ?? []).length) p.push("a shipped report needs checks: what you ran and the result");
  const pairs = x.before_after ?? [];
  const shots = [...(x.shots ?? []), ...pairs.flatMap((b) => [b?.before, b?.after])];
  if (!shots.length) p.push("screenshots are required: capture the real page (Playwright) and list them in shots or before_after");
  else if (x.outcome === "shipped" && !pairs.length) p.push("a shipped report needs before_after: a screenshot of the page before your change and after it");
  for (const s of shots) {
    if (!s?.file) { p.push("a screenshot has no file"); continue; }
    if (!s.caption?.trim()) p.push(`screenshot ${s.file} needs a caption saying what it shows`);
    const why = imageProblem(path.resolve(dir, s.file));
    if (why) p.push(`screenshot ${s.file} ${why}`);
  }
  return p;
}

export function renderReport(r: ReportInput, m: ReportMeta): string {
  const o = OUTCOME[r.outcome];
  const img = (s: Shot) => `<figure><img src="${esc(path.basename(s.file))}" alt="${esc(s.caption)}" loading="lazy"><figcaption>${inline(s.caption)}</figcaption></figure>`;
  const when = new Date(m.at).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const passed = (r.checks ?? []).filter((c) => c.passed).length, total = (r.checks ?? []).length;
  const sec = (title: string, body: string) => body ? `<section><h2>${title}</h2>${body}</section>` : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(m.subtask)} · ${esc(r.title)}</title>
<style>
:root{--paper:#f6f7f9;--sheet:#fff;--ink:#172033;--ink2:#536075;--ink3:#8a94a4;--rule:#dce1e9;--ok:#2f8f63;--okbg:#e6f4ec;--warn:#9a6b00;--warnbg:#fbf1d9;--bad:#b4392f;--badbg:#fbe9e7;--accent:#3456d1}
@media (prefers-color-scheme:dark){:root{--paper:#0f141d;--sheet:#161c27;--ink:#e6ebf3;--ink2:#aeb8c8;--ink3:#7f8a9c;--rule:#2a3344;--okbg:#173126;--warnbg:#33290f;--badbg:#3a1f1d;--accent:#7b93f2}}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
main{max-width:860px;margin:0 auto;padding:40px 24px 64px}
.k{font:600 12px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.04em;color:var(--ink3);text-transform:uppercase}
h1{font-size:30px;line-height:1.2;margin:10px 0 12px;letter-spacing:-.01em}
.badge{display:inline-block;padding:4px 10px;border-radius:999px;font:700 13px/1.2 inherit}
.ok{background:var(--okbg);color:var(--ok)}.warn{background:var(--warnbg);color:var(--warn)}.bad{background:var(--badbg);color:var(--bad)}
.meta{display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:12px;color:var(--ink2);font-size:14px}
.summary{margin:24px 0 0;padding:18px 20px;background:var(--sheet);border:1px solid var(--rule);border-radius:12px;font-size:17px}
section{margin-top:32px}h2{font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:var(--ink2);margin:0 0 12px}
ul{margin:0;padding-left:20px}li{margin:4px 0}code{font:.9em ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--rule);padding:1px 5px;border-radius:4px}
.where{color:var(--ink3);font-size:14px}
table{width:100%;border-collapse:collapse;background:var(--sheet);border:1px solid var(--rule);border-radius:12px;overflow:hidden}
td{padding:10px 14px;border-top:1px solid var(--rule)}tr:first-child td{border-top:0}td.r{text-align:right;white-space:nowrap}
.pass{color:var(--ok);font-weight:700}.fail{color:var(--bad);font-weight:700}
figure{margin:0 0 20px;background:var(--sheet);border:1px solid var(--rule);border-radius:12px;overflow:hidden}
figure img{display:block;width:100%;height:auto}figcaption{padding:10px 14px;font-size:14px;color:var(--ink2)}
.pair{display:grid;grid-template-columns:1fr 1fr;gap:12px}.pair figure{margin:0}.pair .k{display:block;padding:10px 14px 0}
@media (max-width:640px){.pair{grid-template-columns:1fr}}
.card{background:var(--sheet);border:1px solid var(--rule);border-radius:12px;padding:14px 18px}
.card p{margin:4px 0}.mono{font:13px ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--ink2);white-space:pre-wrap}
footer{margin-top:40px;color:var(--ink3);font-size:13px}
.talk{background:var(--sheet);border:1px solid var(--rule);border-radius:12px;padding:12px 16px}.talk summary{cursor:pointer;font-weight:600}.talk a{color:var(--accent)}
.turn{margin-top:12px;padding:10px 12px;border-radius:10px;background:var(--paper)}.turn.you{background:color-mix(in srgb,var(--accent) 10%,var(--sheet))}.turn span{display:block;font-size:12px;color:var(--ink3);margin-bottom:4px}.turn p{margin:0;white-space:pre-wrap;font-size:14.5px}
</style></head><body><main>
<div class="k">${esc(m.key)} · ${esc(m.subtask)}</div>
<h1>${inline(r.title)}</h1>
<span class="badge ${o.tone}">${o.label}</span>
<div class="meta"><span>${esc(m.subtaskTitle)}</span><span>by ${esc(m.agent)}</span><span>${esc(when)}</span>${total ? `<span>${passed}/${total} checks passed</span>` : ""}</div>
<p class="summary">${inline(r.summary)}</p>
${sec("Why", r.why ? `<p>${inline(r.why)}</p>` : "")}
${sec("What changed", (r.changes ?? []).length ? `<ul>${r.changes!.map((c) => `<li>${inline(c.what)}${c.where ? ` <span class="where">· <code>${esc(c.where)}</code></span>` : ""}</li>`).join("")}</ul>` : "")}
${sec("Before and after", (r.before_after ?? []).map((b) => `<div class="pair"><figure><span class="k">Before</span><img src="${esc(path.basename(b.before.file))}" alt="${esc(b.before.caption)}"><figcaption>${inline(b.before.caption)}</figcaption></figure><figure><span class="k">After</span><img src="${esc(path.basename(b.after.file))}" alt="${esc(b.after.caption)}"><figcaption>${inline(b.after.caption)}</figcaption></figure></div>${b.caption ? `<p class="where">${inline(b.caption)}</p>` : ""}`).join(""))}
${sec("Screenshots", (r.shots ?? []).map(img).join(""))}
${sec("How it was checked", total ? `<table>${r.checks!.map((c) => `<tr><td>${inline(c.name)}</td><td class="r ${c.passed ? "pass" : "fail"}">${c.passed ? "✓" : "✗"} ${inline(c.result)}</td></tr>`).join("")}</table>` : "")}
${sec("Review", m.review ? `<div class="card"><p><b>${esc(m.review.by)}</b> · ${m.review.verdict === "approve" ? '<span class="pass">approved</span>' : '<span class="fail">sent back</span>'}</p><p>${inline(m.review.notes)}</p></div>` : "")}
${sec("Task lead's verdict", m.manager ? `<div class="card"><p><b>${m.manager.ready ? '<span class="pass">Ready to merge</span>' : '<span class="fail">Not ready</span>'}</b> · ${inline(m.manager.why)}</p>${m.manager.evidence.length ? `<ul>${m.manager.evidence.map((e) => `<li>${inline(e)}</li>`).join("")}</ul>` : ""}</div>` : "")}
${sec("Notes", (r.notes ?? []).length ? `<ul>${r.notes!.map((n) => `<li>${inline(n)}</li>`).join("")}</ul>` : "")}
${sec("Next", r.next ? `<p>${inline(r.next)}</p>` : "")}
${sec("How it was done", m.conversation?.turns.length ? `<details class="talk"><summary>The worker's conversation · ${m.conversation.turns.length} messages${m.conversation.link ? ` · <a href="${esc(m.conversation.link)}" target="_top">open it in Mission Control</a>` : ""}</summary>${m.conversation.turns.map((t) => `<div class="turn ${t.role}"><span>${t.role === "you" ? "Lannon" : esc(m.agent)} · ${esc(new Date(t.ts).toLocaleString("en-GB", { hour: "2-digit", minute: "2-digit" }))}</span><p>${inline(t.text)}</p></div>`).join("")}</details>` : "")}
${sec("On the branch", `<div class="card"><p class="mono">${esc(m.branch)}</p>${m.commits.length ? `<ul>${m.commits.map((c) => `<li><code>${esc(c.sha.slice(0, 7))}</code> ${esc(c.subject)}</li>`).join("")}</ul>` : "<p>No commits: nothing needed changing.</p>"}${m.diffstat ? `<p class="mono">${esc(m.diffstat)}</p>` : ""}</div>`)}
<footer>Written by ${esc(m.agent)} and rendered by Mission Control.</footer>
</main></body></html>
`;
}

/** Copy the screenshots next to the page and write it. Returns the report's folder. */
export function publishReport(r: ReportInput, m: ReportMeta, inputDir: string, id: string): string {
  const out = path.join(REPORTS, m.subtask, id);
  fs.mkdirSync(out, { recursive: true });
  const shots = [...(r.shots ?? []), ...(r.before_after ?? []).flatMap((b) => [b.before, b.after])];
  for (const s of shots) fs.copyFileSync(path.resolve(inputDir, s.file), path.join(out, path.basename(s.file)));
  writeJson(path.join(out, "report.json"), { input: r, meta: m });
  fs.writeFileSync(path.join(out, "index.html"), renderReport(r, m));
  return out;
}

/** Re-render an existing report with a new review or verdict added. */
export function updateReport(dir: string, patch: Partial<Pick<ReportMeta, "review" | "manager">>) {
  const f = path.join(dir, "report.json");
  if (!fs.existsSync(f)) return;
  const { input, meta } = JSON.parse(fs.readFileSync(f, "utf8")) as { input: ReportInput; meta: ReportMeta };
  const m = { ...meta, ...patch };
  writeJson(f, { input, meta: m });
  fs.writeFileSync(path.join(dir, "index.html"), renderReport(input, m));
}
