// After any merge, the same checks, whoever merged (gh#416, FLOOR-13). #214 was merged from GitHub, outside MC,
// so its post-merge chores were remembered by hand. Each beat reads every project repo's recently closed PRs (gh,
// GET only); a merge whose PR names a Jira key MC tracks gets its repo's recipe: Build & Push on its commit, then
// the staging and prod pods (kubectl get, read only) on that build's digest. Passed: each sub-task's Done is
// prepared as a Needs you row (D3: MC never moves one by itself; Lannon's click does, once its completion report is
// filed), the Nexus line is prepared (MC has no Nexus client, so nothing posts by itself), and the PM's inbox gets
// the report line. A failed or late check is a flag row, never a Done. No Jira date is ever written.
// ~/.ops/merges.json. Server only.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { writeJson } from "./atomic.ts";
import { addDecision } from "./decisions.ts";
import { post } from "./inbox.ts";
import { jiraGetAsync } from "./jira.ts";
import { withLock } from "./lock.ts";
import { doneReportOf } from "./report.ts";
import { repoSlug } from "./shipped.ts";
import { OPS_HOME, listProjects, now } from "./store.ts";

/** Where a repo's build lands: one namespace's pods in one cluster. */
export type PodTarget = { env: "staging" | "prod"; context: string; namespace: string; selector: string };
/** A repo's post-merge recipe: the workflow that builds main, the image it pushes, and the pods that run it. */
export type Recipe = { workflow: string | null; image: string | null; pods: PodTarget[] };

const LITT_PODS = "app.kubernetes.io/name=litt";
export const RECIPES: Record<string, Recipe> = {
  // Staging and prod pull litt:main by themselves about a minute after Build & Push (the 18 Nov rule): no charts roll.
  "Hadrian-MTV/litt": { workflow: "Build & Push", image: "litt", pods: [
    { env: "staging", context: "global-staging", namespace: "legal", selector: LITT_PODS },
    { env: "prod", context: "global-prod", namespace: "legal", selector: LITT_PODS },
  ] },
  "Hadrian-MTV/lms-training-dashboard": { workflow: "Build & Push", image: null, pods: [] },
};
const PLAIN: Recipe = { workflow: null, image: null, pods: [] };
export const recipeOf = (repo: string) => RECIPES[repo] ?? PLAIN;

/** Each project's Nexus deliverable: where its PM posts after a merge (the 292 PM, on DEL-2024). */
export const NEXUS: Record<string, string> = { "ENTAPPS-292": "DEL-2024" };

/** A repo seen for the first time looks back this far, so a merge in the last hour isn't missed and history isn't replayed. */
export const FIRST_LOOK_MS = 60 * 60_000;
/** From the merge (or Lannon's Check again): no build run by then, no finished build, no pods on it, each a flag. */
export const NO_RUN_MS = 15 * 60_000, BUILD_MS = 40 * 60_000, PODS_MS = 50 * 60_000;
/** A settled merge is kept this long, so a later read of the same PRs never files it again. */
const KEEP_MS = 14 * 86_400_000;
export const RESEND_MS = 60_000;

export type Pod = { env: PodTarget["env"]; name: string; started: string | null; digest: string | null; ok: boolean };
export type Sub = { key: string; title: string; status: string; done: boolean; subtask: boolean; parent: string | null;
  /** Lannon's click on its row: Done (moved, with the comment) or Not yet. */
  settled?: { answer: "done" | "later"; at: string };
  sending?: string };
export type Merge = {
  id: string; // Hadrian-MTV/litt#214
  repo: string; n: number; title: string; url: string; sha: string; mergedAt: string;
  keys: string[];
  state: "build" | "pods" | "ready" | "flag" | "dismissed";
  seen: string;
  /** Lannon's Check again: the deadlines run from here instead of the merge. */
  recheck?: string;
  build?: { run: number; url: string; at: string; digest: string | null };
  pods?: Pod[];
  flag?: string;
  subs: Sub[] | null; // null until Jira has been read
  epic: string | null; dept: string | null;
  told: string[]; // inbox keys already posted
};
type Store = { repos: Record<string, { since: string }>; merges: Merge[]; digests: Record<string, string> };

export type KubePod = { metadata: { name: string; deletionTimestamp?: string }; status: { phase?: string; startTime?: string; containerStatuses?: { imageID?: string }[] } };
export type JiraIs = { key: string; summary: string; status: string; done: boolean; subtask: boolean; parent: string | null };
export type MergeIo = {
  repos: () => string[]; // gh slugs, one per project repo
  prefixes: () => string[]; // the Jira projects MC tracks (ENTAPPS)
  gh: (route: string) => Promise<unknown>; // a GET, parsed
  ghText: (route: string) => Promise<string>; // a GET's raw text (a job's log)
  pods: (t: PodTarget) => Promise<KubePod[]>;
  issue: (key: string) => Promise<JiraIs | null>;
  home: (key: string) => { epic: string | null; dept: string | null } | null;
  hasReport: (sub: string) => boolean;
  post: (seat: string, m: { kind: string; key: string; text: string }) => boolean;
};

const FILE = () => path.join(OPS_HOME, "merges.json");
export function readMerges(): Store {
  try { const s = JSON.parse(fs.readFileSync(FILE(), "utf8")) as Store; return { repos: s.repos ?? {}, merges: s.merges ?? [], digests: s.digests ?? {} }; } catch { return { repos: {}, merges: [], digests: {} }; }
}
function save(s: Store) { fs.mkdirSync(path.dirname(FILE()), { recursive: true }); writeJson(FILE(), s); }
const locked = <T>(fn: () => T) => { fs.mkdirSync(OPS_HOME, { recursive: true }); return withLock(path.join(OPS_HOME, ".merges"), fn); };

const KEY = /\b([A-Z][A-Z0-9]+-\d+)\b/g;
/** The Jira keys a PR names: every [KEY] in its title, else one in its branch, of the projects MC tracks. Pure. */
export function keysOf(title: string, branch: string, prefixes: string[]): string[] {
  const ok = (k: string) => prefixes.includes(k.split("-")[0]);
  const t = [...title.matchAll(/\[([A-Z][A-Z0-9]+-\d+)\]/g)].map((m) => m[1]).filter(ok);
  if (t.length) return [...new Set(t)];
  const b = [...branch.toUpperCase().matchAll(KEY)].map((m) => m[1]).filter(ok);
  return b.slice(0, 1);
}

const DIGEST = /sha256:[0-9a-f]{64}/;
/** The digest a build pushed for a commit, from its log: the image tagged with the short commit, else main's. Pure. */
export function digestIn(log: string, image: string, sha: string): string | null {
  const esc = image.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  for (const tag of [sha.slice(0, 7), "main"]) {
    const m = log.match(new RegExp(`${esc}:${tag}@(sha256:[0-9a-f]{64})`));
    if (m) return m[1];
  }
  return null;
}

const short = (d: string | null) => (d ? d.slice(0, 15) : "none");
const sha7 = (s: string) => s.slice(0, 7);
const pt = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " PT";
const ptTime = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { timeZone: "America/Los_Angeles", hour: "numeric", minute: "2-digit" });

type Run = { id: number; name: string; status: string; conclusion: string | null; head_sha: string; head_branch: string; event: string; created_at: string; updated_at: string; html_url: string };
const runsOf = (x: unknown) => ((x as { workflow_runs?: Run[] })?.workflow_runs ?? []);

async function digestOf(io: MergeIo, st: Store, repo: string, run: Run, image: string): Promise<string | null> {
  const k = `${repo}#${run.id}`;
  if (st.digests[k]) return st.digests[k];
  const jobs = ((await io.gh(`repos/${repo}/actions/runs/${run.id}/jobs`)) as { jobs?: { id: number }[] })?.jobs ?? [];
  for (const j of jobs) {
    const d = digestIn(await io.ghText(`repos/${repo}/actions/jobs/${j.id}/logs`), image, run.head_sha);
    if (d) { st.digests[k] = d; return d; }
  }
  return null;
}

const flag = (m: Merge, why: string) => { m.state = "flag"; m.flag = why; };
const from = (m: Merge) => Date.parse(m.recheck ?? m.mergedAt);

/** One step of a merge's recipe: Build & Push, then the pods. Waits, passes, or flags. */
async function advance(m: Merge, st: Store, io: MergeIo, at: string) {
  const r = recipeOf(m.repo), age = Date.parse(at) - from(m);
  if (m.state === "build") {
    if (!r.workflow) { m.state = "pods"; }
    else {
      const run = runsOf(await io.gh(`repos/${m.repo}/actions/runs?head_sha=${m.sha}&per_page=30`))
        .filter((x) => x.name === r.workflow && x.head_branch === "main").sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      if (!run) { if (age > NO_RUN_MS) flag(m, `no ${r.workflow} run on ${sha7(m.sha)} ${Math.round(age / 60_000)} minutes after the merge`); return; }
      if (run.status !== "completed") { if (age > BUILD_MS) flag(m, `${r.workflow} is still ${run.status.replace(/_/g, " ")} ${Math.round(age / 60_000)} minutes after the merge (${run.html_url})`); return; }
      if (run.conclusion !== "success") { flag(m, `${r.workflow} ended ${run.conclusion ?? "without a result"} on ${sha7(m.sha)} (${run.html_url})`); return; }
      const digest = r.image ? await digestOf(io, st, m.repo, run, r.image) : null;
      if (r.image && !digest) { flag(m, `${r.workflow} passed, but its log names no ${r.image} digest for ${sha7(m.sha)} (${run.html_url})`); return; }
      m.build = { run: run.id, url: run.html_url, at: run.updated_at, digest };
      m.state = "pods";
    }
  }
  if (m.state !== "pods") return;
  if (!r.pods.length) { m.state = "ready"; return; }
  // Ours, or a later build of main's (which carries this merge too), counts as live.
  const ok = new Set([m.build?.digest].filter(Boolean) as string[]);
  let later: Run[] | null = null;
  const accepts = async (d: string | null) => {
    if (!d) return false;
    if (ok.has(d)) return true;
    later ??= runsOf(await io.gh(`repos/${m.repo}/actions/runs?branch=main&event=push&status=success&per_page=20`))
      .filter((x) => x.name === r.workflow && x.id !== m.build?.run && x.created_at > m.mergedAt);
    for (const x of later) { const ld = await digestOf(io, st, m.repo, x, r.image!); if (ld) ok.add(ld); }
    return ok.has(d);
  };
  const pods: Pod[] = [];
  const unread: string[] = [];
  for (const t of r.pods) {
    let items: KubePod[];
    try { items = await io.pods(t); } catch (e) { unread.push(`couldn't read the ${t.env} pods (${(e as Error).message.slice(0, 160)})`); continue; }
    const live = items.filter((p) => p.status.phase === "Running" && !p.metadata.deletionTimestamp);
    if (!live.length) pods.push({ env: t.env, name: "(no running pod)", started: null, digest: null, ok: false });
    for (const p of live) {
      const digest = p.status.containerStatuses?.[0]?.imageID?.match(DIGEST)?.[0] ?? null;
      pods.push({ env: t.env, name: p.metadata.name, started: p.status.startTime ?? null, digest, ok: await accepts(digest) });
    }
  }
  m.pods = pods;
  if (!unread.length && pods.every((p) => p.ok)) { m.state = "ready"; return; }
  // Pods roll about a minute after the build; a slow build still gives them ten minutes.
  if (age <= PODS_MS || Date.parse(at) - Date.parse(m.build?.at ?? m.mergedAt) <= 10 * 60_000) return;
  const off = pods.filter((p) => !p.ok);
  flag(m, [...unread, ...(off.length ? [`${off.map((p) => `${p.env} ${p.name} runs ${short(p.digest)}`).join("; ")}, not ${r.workflow}'s ${short(m.build?.digest ?? null)} ${Math.round(age / 60_000)} minutes after the merge`] : [])].join("; "));
}

/** The pod check in one line, for the row, the PM and the Jira comment. Pure. */
export function podLine(m: Merge): string {
  const r = recipeOf(m.repo);
  const build = m.build ? `${r.workflow} gave ${short(m.build.digest)}` : r.workflow ? `${r.workflow} not finished` : "no build to wait on";
  if (!r.pods.length) return m.build ? `${r.workflow} passed (${m.build.url}); this repo has no pods to check.` : "This repo has no build or pods to check.";
  // Each environment's pods on the same build, in one clause: "staging litt-a and litt-ingest-b on it since 3:14 PM PT".
  const said = (p: Pod) => (!p.ok ? `on ${short(p.digest)}` : p.digest === m.build?.digest ? "on it" : `on a later build of main, ${short(p.digest)}`);
  const groups = new Map<string, Pod[]>();
  for (const p of m.pods ?? []) groups.set(`${p.env}|${said(p)}`, [...(groups.get(`${p.env}|${said(p)}`) ?? []), p]);
  const ps = [...groups.values()].map((g) => `${g[0].env} ${g.map((p) => p.name).join(" and ")} ${said(g[0])}${g[0].started ? ` since ${ptTime(g[0].started)} PT` : ""}`);
  return `${build}; ${ps.join("; ") || "pods not read yet"}.`;
}

/** The Nexus update for a passed merge, ready to post, or null when its project has no deliverable. Pure. */
export function nexusOf(m: Merge): { deliverable: string; text: string } | null {
  const d = m.epic ? NEXUS[m.epic] : undefined;
  if (!d || m.state !== "ready") return null;
  const what = m.title.replace(/^(\[[A-Z][A-Z0-9]+-\d+\]\s*)+/, "");
  const live = recipeOf(m.repo).pods.length ? " It is live on staging and production." : "";
  return { deliverable: d, text: `Merged ${m.keys.join(", ")} (${m.url}) on ${pt(m.mergedAt)}: ${what}.${live}` };
}

/** The PM's report line for a passed or flagged merge. Pure. */
export function reportLine(m: Merge, hasReport: (sub: string) => boolean): string {
  const head = `[Mission Control, after ${m.repo}#${m.n} merged on ${pt(m.mergedAt)}, commit ${sha7(m.sha)}: ${m.url}]`;
  if (m.state === "flag") return `${head}\nA post-merge check failed: ${m.flag}. No Done is offered until it passes; Lannon has a flag row on Needs you with Check again. Put it in your next report as blocked.`;
  const subs = (m.subs ?? []).map((s) => s.done ? `${s.key} is already ${s.status}.`
    : !s.subtask ? `${s.key} is a ticket, not a sub-task: its status stays your call.`
    : hasReport(s.key) ? `${s.key} (${s.status}): its Done is prepared on Needs you for Lannon's click (D3: MC doesn't move it by itself).`
    : `${s.key} (${s.status}): file its completion report first; its Done row appears on Needs you once the report is filed.`);
  const nx = nexusOf(m);
  return [head, `Post-merge checks passed. ${podLine(m)}`, ...subs,
    nx ? `Nexus ${nx.deliverable}, prepared for you to post (MC doesn't post it): "${nx.text}"` : "",
    `Carry this into your next report${m.epic ? ` (ops report pm ${m.epic})` : ""}.`].filter(Boolean).join("\n");
}

/**
 * One beat: each project repo's newly merged PRs that name a tracked Jira key are filed, and every merge in
 * flight takes its next step. Jira is read for its sub-tasks; a merge that passed or flagged tells its PM once
 * (its director when it has no project). Nothing here writes to Jira, GitHub, Nexus or a cluster.
 */
export async function beatMerges(io: MergeIo, at = now()): Promise<string[]> {
  const st = locked(readMerges), lines: string[] = [], prefixes = io.prefixes();
  for (const repo of io.repos()) {
    const since = st.repos[repo]?.since ?? new Date(Date.parse(at) - FIRST_LOOK_MS).toISOString();
    let prs: { number: number; title: string; html_url: string; merged_at: string | null; merge_commit_sha: string | null; head?: { ref?: string } }[];
    try { prs = ((await io.gh(`repos/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=30`)) as typeof prs) ?? []; }
    catch (e) { lines.push(`${repo}: couldn't read its PRs (${(e as Error).message.slice(0, 160)})`); continue; }
    let newest = since;
    for (const p of prs) {
      if (!p.merged_at || !p.merge_commit_sha || p.merged_at <= since) continue;
      if (p.merged_at > newest) newest = p.merged_at;
      const id = `${repo}#${p.number}`, keys = keysOf(p.title, p.head?.ref ?? "", prefixes);
      if (!keys.length || st.merges.some((m) => m.id === id)) continue;
      st.merges.push({ id, repo, n: p.number, title: p.title, url: p.html_url, sha: p.merge_commit_sha, mergedAt: p.merged_at, keys, state: "build", seen: at, subs: null, epic: null, dept: null, told: [] });
      lines.push(`${id} merged (${keys.join(", ")}): its checks start`);
    }
    st.repos[repo] = { since: newest };
  }
  for (const m of st.merges) {
    try {
      if (m.state === "build" || m.state === "pods") {
        const was = m.state;
        await advance(m, st, io, at);
        const is = m.state as Merge["state"]; // advance moved it
        if (is !== was) lines.push(`${m.id}: ${is === "flag" ? `flag: ${m.flag}` : is === "ready" ? `checks passed. ${podLine(m)}` : "built"}`);
      }
      // Jira, for its sub-tasks: once, then each beat while one is still open and unanswered.
      if (m.subs === null || (m.state === "ready" && m.subs.some((s) => s.subtask && !s.done && !s.settled))) {
        const subs: Sub[] = [];
        for (const k of m.keys) {
          const is = await io.issue(k);
          const was = m.subs?.find((s) => s.key === k);
          if (is) subs.push({ key: k, title: is.summary, status: is.status, done: is.done, subtask: is.subtask, parent: is.parent, ...(was?.settled ? { settled: was.settled } : {}) });
        }
        if (!subs.length) continue; // Jira didn't answer: read again next beat
        m.subs = subs;
        if (!m.epic) { const h = subs.map((s) => io.home(s.parent ?? s.key)).find(Boolean); m.epic = h?.epic ?? null; m.dept = h?.dept ?? null; }
      }
      if (m.state === "ready" || m.state === "flag") {
        const k = `merge:${m.id}:${m.state}${m.recheck ? `:${m.recheck}` : ""}`;
        const seat = m.epic ? `pm.${m.epic}` : m.dept ? `director.${m.dept}` : null;
        if (seat && !m.told.includes(k)) {
          if (io.post(seat, { kind: m.state === "flag" ? "merge-flag" : "merge", key: k, text: reportLine(m, io.hasReport) })) lines.push(`${m.id}: ${seat} told`);
          m.told.push(k); // a post that wasn't fresh was already in its inbox
        }
      }
    } catch (e) { lines.push(`${m.id}: ${(e as Error).message.slice(0, 200)}`); }
  }
  locked(() => {
    // Lannon's clicks since this beat read the store win: keep his answers, take this beat's checks.
    const cur = readMerges(), keep = Date.parse(at) - KEEP_MS;
    const merged = st.merges.map((m) => {
      const c = cur.merges.find((x) => x.id === m.id);
      if (!c) return m;
      if (c.state === "dismissed" || (c.recheck ?? "") > (m.recheck ?? "")) return c;
      return { ...m, subs: m.subs?.map((s) => { const cs = c.subs?.find((x) => x.key === s.key); return cs?.settled || cs?.sending ? { ...s, ...(cs.settled ? { settled: cs.settled, done: cs.done || s.done } : {}), ...(cs.sending ? { sending: cs.sending } : {}) } : s; }) ?? c.subs };
    }).filter((m) => Date.parse(m.mergedAt) > keep);
    save({ repos: { ...cur.repos, ...st.repos }, merges: merged, digests: { ...cur.digests, ...st.digests } });
  });
  return lines;
}

export type MergeRow = { id: string; merge: string; kind: "merged" | "flag"; rank: number; key: string | null; subtask: string | null; dept: string | null; title: string; detail: string; since: string;
  buttons: { label: string; answer: Answer; key?: string }[] };
export type Answer = "done" | "later" | "recheck" | "dismiss";

/** The Needs you rows: a sub-task's prepared Done, once the checks passed and its report is filed; a failed check, as a flag. Pure. */
export function mergeRows(all: Merge[], hasReport: (sub: string) => boolean): MergeRow[] {
  const rows: MergeRow[] = [];
  for (const m of all) {
    if (m.state === "flag") rows.push({ id: `mf:${m.id}`, merge: m.id, kind: "flag", rank: 7, key: m.subs?.[0]?.parent ?? m.keys[0], subtask: m.keys[0], dept: m.dept, since: m.recheck ?? m.mergedAt,
      title: `${m.repo.split("/")[1]} #${m.n}'s post-merge check failed: no Done until it passes`,
      detail: `${m.flag}. ${m.url}, merged ${pt(m.mergedAt)} (${sha7(m.sha)}). Its PM was told. Check again runs the checks on the next beat.`,
      buttons: [{ label: "Check again", answer: "recheck" }, { label: "Dismiss", answer: "dismiss" }] });
    if (m.state !== "ready") continue;
    for (const s of m.subs ?? []) {
      if (!s.subtask || s.done || s.settled || !hasReport(s.key)) continue;
      const t = s.title.length > 70 ? `${s.title.slice(0, 68)}…` : s.title;
      rows.push({ id: `md:${m.id}:${s.key}`, merge: m.id, kind: "merged", rank: 22, key: s.parent, subtask: s.key, dept: m.dept, since: m.build?.at ?? m.mergedAt,
        title: `Merged and checked: move ${t} (${s.key}) to Done?`,
        detail: `${m.url}, merged ${pt(m.mergedAt)} (${sha7(m.sha)}). ${podLine(m)} Its completion report is filed. Done comments the PR link and this check on ${s.key}, then moves it from ${s.status}; no dates change. Nothing moves until you click.`,
        buttons: [{ label: "Move to Done", answer: "done", key: s.key }, { label: "Not yet", answer: "later", key: s.key }] });
    }
  }
  return rows;
}

/** The comment a Done leaves on the sub-task: the PR, the commit and the pod check. Pure. */
export const doneComment = (m: Merge) => `Done: merged in ${m.url} (commit ${sha7(m.sha)}, ${pt(m.mergedAt)}). Post-merge check: ${podLine(m)} Checked by Mission Control; moved on Lannon's click.`;

export type AnswerIo = { isDone: (key: string) => Promise<boolean>; comment: (key: string, body: string) => Promise<unknown>; done: (key: string) => Promise<unknown>; hasReport: (sub: string) => boolean };
export type Answered = { ok: true; note: string } | { ok: false; status: number; error: string };

/**
 * Lannon answered a row. Done only on a merge whose checks passed, for a sub-task with its completion report,
 * read from Jira again first (already Done is fine); it comments, then moves the status, nothing else. Check again
 * restarts a flagged merge's checks from now. Each answer is in the decision log.
 */
export async function answerMerge(id: string, answer: Answer, key: string | undefined, io: AnswerIo, at = now()): Promise<Answered> {
  const picked = locked((): Answered | { m: Merge; s: Sub | null } => {
    const st = readMerges(), m = st.merges.find((x) => x.id === id);
    if (!m) return { ok: false, status: 404, error: "that merge is no longer watched" };
    if (answer === "recheck" || answer === "dismiss") {
      if (m.state !== "flag") return { ok: false, status: 409, error: "its checks aren't flagged now" };
      if (answer === "recheck") { m.state = "build"; m.recheck = at; delete m.flag; delete m.build; delete m.pods; } else m.state = "dismissed";
      save(st);
      return { m, s: null };
    }
    const s = m.subs?.find((x) => x.key === key);
    if (!s) return { ok: false, status: 404, error: `${key ?? "that sub-task"} isn't on ${m.id}` };
    if (s.settled) return { ok: false, status: 409, error: `already answered: ${s.settled.answer === "done" ? "Done" : "Not yet"}` };
    if (answer === "later") { s.settled = { answer, at }; save(st); return { m, s }; }
    if (m.state !== "ready") return { ok: false, status: 409, error: "its post-merge checks haven't passed: no Done" };
    if (!s.subtask) return { ok: false, status: 409, error: `${s.key} isn't a sub-task` };
    if (!io.hasReport(s.key)) return { ok: false, status: 409, error: `${s.key} has no completion report saying it's done` };
    if (s.sending && Date.parse(at) - Date.parse(s.sending) < RESEND_MS) return { ok: false, status: 409, error: "already moving; wait a minute" };
    s.sending = at; save(st);
    return { m, s };
  });
  if ("ok" in picked) return picked;
  const { m, s } = picked;
  const log = (choice: number, said: string, question: string, options: string[]) => addDecision({ ts: at, key: s?.parent ?? m.keys[0], ...(s ? { subtask: s.key } : {}), id: `merge_${m.repo.split("/")[1]}_${m.n}${s ? `_${s.key}` : ""}`, question, options, recommend: 0, choice, answer: said, by: "Lannon", from: "Mission Control" });
  if (!s) {
    log(answer === "recheck" ? 0 : 1, answer === "recheck" ? "Check again" : "Dismiss", `${m.id}'s post-merge check failed (${m.flag ?? "flagged"}): check again?`, ["Check again", "Dismiss"]);
    return { ok: true, note: answer === "recheck" ? "Checks run again on the next beat" : "Flag dismissed" };
  }
  const question = `Move ${s.key} to Done after ${m.id} merged and its checks passed?`;
  if (answer === "later") { log(1, "Not yet", question, ["Move to Done", "Not yet"]); return { ok: true, note: `${s.key} stays ${s.status}` }; }
  let note: string;
  try {
    if (await io.isDone(s.key)) note = `${s.key} was already Done in Jira`;
    else { await io.comment(s.key, doneComment(m)); await io.done(s.key); note = `${s.key} moved to Done, with the PR link and the pod check`; }
  } catch (e) {
    locked(() => { const st = readMerges(); const x = st.merges.find((y) => y.id === id)?.subs?.find((y) => y.key === s.key); if (x) delete x.sending; save(st); });
    return { ok: false, status: 502, error: `Jira didn't take it: ${(e as Error).message.slice(0, 200)}` };
  }
  locked(() => { const st = readMerges(); const x = st.merges.find((y) => y.id === id)?.subs?.find((y) => y.key === s.key); if (x) { x.settled = { answer: "done", at }; x.done = true; x.status = "Done"; delete x.sending; } save(st); });
  log(0, "Move to Done", question, ["Move to Done", "Not yet"]);
  return { ok: true, note };
}

// ── the real world ─────────────────────────────────────────────────────────

const run = (cmd: string, args: string[], timeout = 120_000) => new Promise<string>((resolve, reject) =>
  execFile(cmd, args, { encoding: "utf8", maxBuffer: 256 << 20, timeout }, (e, out, err) => (e ? reject(new Error(`${cmd} ${args.slice(0, 3).join(" ")}: ${(err || e.message).trim().slice(-300)}`)) : resolve(out))));

/** A key's row on any department's cached board: its epic and department. */
function cachedHome(key: string): { epic: string | null; dept: string | null } | null {
  const dir = path.join(OPS_HOME, "cache");
  for (const f of fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => /^board-.+\.json$/.test(x)) : []) {
    try {
      const rows = (JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")) as { rows?: { key: string; epic?: string; isEpic?: boolean }[] }).rows ?? [];
      const r = rows.find((x) => x.key === key);
      if (r) return { epic: r.isEpic ? r.key : r.epic || null, dept: f.slice(6, -5) };
    } catch { /* a half-written cache: the next */ }
  }
  return null;
}

export const liveMergeIo = (): MergeIo => ({
  repos: () => [...new Set(listProjects().map((p) => (p.repo ? repoSlug(p.repo) : null)).filter((x): x is string => !!x))],
  prefixes: () => [...new Set(listProjects().map((p) => p.jira?.project).filter((x): x is string => !!x))],
  gh: async (route) => JSON.parse(await run("gh", ["api", "--method", "GET", route])),
  // Build logs carry colour codes, which gh refuses to print unless told; they're stripped before matching.
  ghText: async (route) => (await run("gh", ["api", "--method", "GET", "--allow-escape-sequences", route])).replace(/\x1b\[[0-9;]*[A-Za-z]/g, ""),
  // Read only: get, nothing else.
  pods: async (t) => (JSON.parse(await run("kubectl", ["--context", t.context, "-n", t.namespace, "get", "pods", "-l", t.selector, "-o", "json", "--request-timeout=20s"], 60_000)) as { items: KubePod[] }).items,
  issue: async (key) => {
    type Is = { key: string; fields: { summary: string; status: { name: string; statusCategory: { key: string } }; parent?: { key: string }; issuetype?: { subtask?: boolean } } };
    try {
      const i = await jiraGetAsync<Is>(`/issue/${key}`, { fields: "summary,status,parent,issuetype" });
      return { key, summary: i.fields.summary, status: i.fields.status.name, done: i.fields.status.statusCategory.key === "done", subtask: !!i.fields.issuetype?.subtask, parent: i.fields.parent?.key ?? null };
    } catch { return null; }
  },
  home: cachedHome,
  hasReport: (sub) => !!doneReportOf(sub).done,
  post: (seat, m) => post(seat, m).fresh,
});
