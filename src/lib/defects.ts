// Every stop for Lannon that isn't a real decision is a defect (gh#461, part of #396). Lannon, 30 Nov:
// "this system was suppose to make my life easier not spend all this time fixing self made bugs and
// approvals getting stuck". Only production data, legal wording, scope and dates may stop a seat for
// him; anything else that does (a permission dialog, a 'say go' menu, a relaunch, a refusal of a
// seat's own ops command) is logged here with the seat, ticket, exact command, when, and how long it
// waited, and filed on (or counted onto) one GitHub issue per root so the root gets fixed. Fed by the
// permission rows (gh#417), the choice rows (gh#412), the not-running wakes (gh#442) and ops's exit 1
// from a seat. ~/.ops/defects.jsonl: append-only, one line per open, end or filing, folded by id. Server only.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { writeJson } from "./atomic.ts";
import { withLock } from "./lock.ts";
import { OPS_HOME, now } from "./store.ts";

export type DefectKind = "permission" | "choice" | "not-running" | "refusal";
export const DEFECT_KINDS: DefectKind[] = ["permission", "choice", "not-running", "refusal"];
export const KIND_WORD: Record<DefectKind, string> = { permission: "permission dialog", choice: "choice menu", "not-running": "seat not running", refusal: "ops refusal" };

export type Defect = {
  /** The stop's identity: the same dialog in the same pane, first seen at the same time, is one defect however many beats it sits. */
  id: string;
  kind: DefectKind;
  /** The seat's id (seat:<KEY>:builder, mgr:<KEY>, agent:<id>) or window name, and its ticket, when known. */
  seat: string | null;
  title: string;
  key: string | null;
  /** The exact command or dialog that stopped it. */
  command: string | null;
  /** A refusal's message, a menu's question, a wake's unread message. */
  message?: string;
  since: string;
  /** When it cleared, and how long it waited (a point event, a refusal or a wake, ends as it starts). */
  ended?: string;
  waited_ms?: number;
  /** The root it's filed under: one GitHub issue per signature. */
  sig: string;
  issue?: number;
};

/** A stop as a feed hands it in: everything but what this file works out. */
export type Stop = Omit<Defect, "kind" | "sig" | "ended" | "waited_ms" | "issue"> & { sig?: string };

const FILE = () => path.join(OPS_HOME, "defects.jsonl");
const ISSUES = () => path.join(OPS_HOME, "defect-issues.json");
const locked = <T>(fn: () => T) => { fs.mkdirSync(OPS_HOME, { recursive: true }); return withLock(path.join(OPS_HOME, ".defects"), fn); };
const append = (lines: Partial<Defect>[]) => { if (lines.length) fs.appendFileSync(FILE(), lines.map((l) => JSON.stringify(l)).join("\n") + "\n"); };

/** Every defect, its lines folded by id in the order written. */
export function readDefects(): Defect[] {
  let raw = "";
  try { raw = fs.readFileSync(FILE(), "utf8"); } catch { return []; }
  const by = new Map<string, Defect>();
  for (const l of raw.split("\n")) {
    if (!l.trim()) continue;
    try { const x = JSON.parse(l) as Partial<Defect>; if (x.id) by.set(x.id, { ...(by.get(x.id) ?? {}), ...x } as Defect); } catch { /* a torn line */ }
  }
  return [...by.values()].filter((d) => d.kind && d.since);
}

const norm = (s: string) => s.replace(/\b[A-Z][A-Z0-9]+-\d+\b/g, "KEY").replace(/gh#\d+|#\d+/g, "#N").replace(/\d+/g, "N").replace(/\s+/g, " ").trim();

/** The root a stop files under: its kind and the command's leading words (a refusal, with its reason). Pure. */
export function sigOf(d: Pick<Defect, "kind" | "command" | "message" | "seat" | "title">): string {
  const words = (d.command ?? "").trim().split(/\s+/).filter((w) => /^[a-z][a-z0-9._-]*$/i.test(w));
  const lead = words.slice(0, /^(ops|gh|git)$/.test(words[0] ?? "") ? 3 : 1).join(" ");
  if (d.kind === "permission") return `permission: ${norm(lead || d.command?.slice(0, 40) || "a tool")}`;
  if (d.kind === "refusal") return `refusal: ${words.slice(0, 2).join(" ") || "ops"}: ${norm(d.message ?? "").slice(0, 80)}`;
  if (d.kind === "not-running") return `not-running: ${roleWord(d.seat, d.title)}`;
  return `choice: ${roleWord(d.seat, d.title)}: ${norm(d.message ?? "").slice(0, 60)}`;
}
function roleWord(seat: string | null, title: string): string {
  const s = seat ?? "";
  if (/:builder$/.test(s) || /\bBuilder\b/.test(title)) return "Builder";
  if (/:reviewer$/.test(s) || /\bReviewer\b/.test(title)) return "Reviewer";
  if (/:planner$/.test(s) || /\bPlanner\b/.test(title)) return "Planner";
  if (s.startsWith("mgr:") || /task lead/i.test(title)) return "task lead";
  if (s.startsWith("proj:") || /project manager/i.test(title)) return "project manager";
  if (s.startsWith("dir:") || /director/i.test(title)) return "director";
  if (s.startsWith("agent:") || /^Agent \d/.test(title)) return "agent";
  return title || "a seat";
}

/** A choice that is a real decision (production data, legal wording, scope, dates): never a defect. Pure. */
export const REAL_DECISION = /\b(scope|deadline|due|dates?|legal|wording|attorney|production|prod data|customer data|personal data)\b/i;

/**
 * One feed's scan: the stops it sees now. A new one is an open line; one already open is left alone
 * (a second beat never duplicates it); an open one of this kind no longer seen is ended, with how long
 * it waited. Only the kinds whose stops last (permission, choice) are ended here.
 */
export function noteStops(kind: "permission" | "choice", seen: Stop[], at = now()): { opened: Defect[]; ended: Defect[] } {
  return locked(() => {
    const all = readDefects(), ids = new Set(all.map((d) => d.id)), live = new Set(seen.map((s) => s.id));
    const opened = seen.filter((s) => !ids.has(s.id)).map((s): Defect => ({ ...s, kind, sig: s.sig ?? sigOf({ ...s, kind }) }));
    const ended = all.filter((d) => d.kind === kind && !d.ended && !live.has(d.id)).map((d) => ({ ...d, ended: at, waited_ms: Math.max(0, Date.parse(at) - Date.parse(d.since)) }));
    append([...opened, ...ended.map((d) => ({ id: d.id, ended: d.ended, waited_ms: d.waited_ms }))]);
    return { opened, ended };
  });
}

/** A point stop (a refusal, a not-running wake): one line, ended as it's written. Once per id. */
export function recordDefect(s: Stop & { kind: DefectKind; waited_ms?: number }, at = now()): Defect | null {
  return locked(() => {
    if (readDefects().some((d) => d.id === s.id)) return null;
    const d: Defect = { ...s, sig: s.sig ?? sigOf(s), ended: at, waited_ms: s.waited_ms ?? 0 };
    append([d]);
    return d;
  });
}

const hash = (...xs: (string | null | undefined)[]) => createHash("sha1").update(JSON.stringify(xs)).digest("hex").slice(0, 12);

/** The permission rows as stops: every prompt in a seat's pane. */
export const permissionStops = (rows: { id: string; surface: string; title: string; seat: string | null; key: string | null; command: string | null; tool: string; text: string; since: string }[]): Stop[] =>
  rows.map((p) => ({ id: `permission:${p.id}@${p.since}`, seat: p.seat ?? p.title, title: p.title, key: p.key, command: p.command ?? p.tool, message: p.text, since: p.since }));

/** The choice rows as stops: every menu in a seat's pane that isn't one of his real decisions. */
export const choiceStops = (rows: { id: string; title: string; seat: string | null; key: string | null; header: string | null; question: string; options: { label: string }[]; since: string }[]): Stop[] =>
  rows.filter((c) => !REAL_DECISION.test([c.header, c.question, ...c.options.map((o) => o.label)].join(" ")))
    .map((c) => ({ id: `choice:${c.id}@${c.since}`, seat: c.seat ?? c.title, title: c.title, key: c.key, command: `${c.header ? `${c.header}: ` : ""}${c.question}`.slice(0, 200), message: c.options.map((o) => o.label).join(" / ").slice(0, 200), since: c.since }));

/** A seat not running with unread work, woken by Mission Control (gh#442): one defect per message. */
export function noteNotRunning(w: { seat: string; title: string; key: string; msg: { name: string; kind: string; at: string } }, at = now()): Defect | null {
  return recordDefect({ kind: "not-running", id: `not-running:${w.seat}:${w.msg.name}`, seat: w.seat, title: w.title, key: w.key, command: `ops agent wake (${w.title})`,
    message: `its ${w.msg.kind || "inbox"} message waited unread since ${w.msg.at} with no live window`, since: w.msg.at, waited_ms: Math.max(0, Date.parse(at) - (Date.parse(w.msg.at) || Date.parse(at))) }, at);
}

/** Who ran this ops command, from its launch env: a seat, a worker, or a lead's role. Null: Lannon or the app. */
export function seatFromEnv(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.OPS_SEAT) return env.OPS_SEAT;
  if (env.OPS_WORKER) return `agent:${env.OPS_WORKER}`;
  if (env.OPS_ROLE) return `${env.OPS_ROLE}${env.OPS_CHAIN_SCOPE ? `:${env.OPS_CHAIN_SCOPE}` : ""}`;
  return null;
}

/** A seat's ops command refused (exit 1): the command and the message it died with. */
export function noteRefusal(argv: string[], message: string, env: NodeJS.ProcessEnv = process.env, at = now()): Defect | null {
  const seat = seatFromEnv(env);
  if (!seat) return null;
  const command = ["ops", ...argv].map((w) => (/^[\w@%+=:,./#-]+$/.test(w) ? w : JSON.stringify(w))).join(" ").slice(0, 300);
  return recordDefect({ kind: "refusal", id: `refusal:${hash(seat, command, message, at)}`, seat, title: seat, key: env.OPS_LAUNCH_SUB || env.OPS_LAUNCH_JIRA || null, command, message: message.trim().slice(0, 400), since: at }, at);
}

// ── filing: one GitHub issue per root, each new defect counted onto it ──────────────────────────────

export type FileIo = {
  /** An open issue with exactly this title, if one exists. */
  find: (title: string) => number | null;
  create: (title: string, body: string) => number | null;
  comment: (issue: number, body: string) => boolean;
};

/** A prompt still open is filed once it has waited this long; an ended one at once. */
export const FILE_AFTER_MS = 30 * 60_000;
const hm = (iso: string) => new Date(iso).toLocaleString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " PT";
export const waitWord = (ms: number | undefined) => (ms === undefined ? "still waiting" : ms < 60_000 ? `${Math.round(ms / 1000)} s` : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`);
export const issueTitle = (sig: string) => `Defect: ${sig}`.slice(0, 200);

/** One evidence line per defect: when, seat, ticket, the command, how long it waited. Pure. */
export const evidenceLine = (d: Defect) => `- ${hm(d.since)} · ${d.title}${d.seat && d.seat !== d.title ? ` (\`${d.seat}\`)` : ""}${d.key ? ` · ${d.key}` : ""} · \`${(d.command ?? "").replace(/`/g, "'")}\`${d.message && d.kind !== "permission" ? ` · ${d.message.replace(/\s+/g, " ").slice(0, 200)}` : ""} · waited ${d.ended ? waitWord(d.waited_ms) : `${waitWord(undefined)} (${waitWord(Date.now() - Date.parse(d.since))} so far)`}`;

function issueBody(sig: string, ds: Defect[]): string {
  const k = ds[0].kind;
  return [`A ${KIND_WORD[k]} stopped a seat for Lannon on something that isn't a real decision (gh#461). Only production data, legal wording, scope and dates may stop a seat for him; this is a defect to fix at the root.`, "",
    `**Root:** \`${sig}\``, "", "**Evidence** (from `~/.ops/defects.jsonl`):", ...ds.map(evidenceLine), "",
    "Each new stop with this root is counted onto this issue as a comment. Part of #396."].join("\n");
}

/**
 * The beat's filing: each defect not filed yet (ended, or open past FILE_AFTER_MS), grouped by root.
 * A root with an issue gets one comment counting the new ones; a root without one gets an open issue
 * with that title if there is one, else a new issue. Each filed defect is marked with its issue.
 */
export function fileDefects(io: FileIo, at = now()): { issue: number; sig: string; count: number; created: boolean }[] {
  return locked(() => {
    const map = (() => { try { return JSON.parse(fs.readFileSync(ISSUES(), "utf8")) as Record<string, number>; } catch { return {} as Record<string, number>; } })();
    const due = readDefects().filter((d) => !d.issue && (d.ended || Date.parse(at) - Date.parse(d.since) >= FILE_AFTER_MS));
    const by = new Map<string, Defect[]>();
    for (const d of due) by.set(d.sig, [...(by.get(d.sig) ?? []), d]);
    const done: { issue: number; sig: string; count: number; created: boolean }[] = [];
    const total = (sig: string) => readDefects().filter((d) => d.sig === sig).length;
    for (const [sig, ds] of by) {
      let n: number | null = map[sig] ?? io.find(issueTitle(sig)), created = false;
      if (n == null) { n = io.create(issueTitle(sig), issueBody(sig, ds)); created = n != null; }
      else if (!io.comment(n, [`${ds.length} more (${total(sig)} in all):`, ...ds.map(evidenceLine)].join("\n"))) continue;
      if (n == null) continue;
      map[sig] = n;
      append(ds.map((d) => ({ id: d.id, issue: n! })));
      done.push({ issue: n, sig, count: ds.length, created });
    }
    writeJson(ISSUES(), map);
    return done;
  });
}

/** The live filing, on Mission Control's own repo. */
export function ghFileIo(repo = path.resolve(import.meta.dirname, "../..")): FileIo {
  const gh = (args: string[]) => execFileSync("gh", args, { cwd: repo, encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"] });
  return {
    find: (title) => { try { return (JSON.parse(gh(["issue", "list", "--state", "open", "--search", `"${title.replace(/"/g, "")}" in:title`, "--json", "number,title", "--limit", "20"])) as { number: number; title: string }[]).find((i) => i.title === title)?.number ?? null; } catch { return null; } },
    create: (title, body) => { try { return Number(gh(["issue", "create", "--title", title, "--body", body]).trim().match(/\/issues\/(\d+)/)?.[1]) || null; } catch { return null; } },
    comment: (n, body) => { try { gh(["issue", "comment", String(n), "--body", body]); return true; } catch { return false; } },
  };
}

// ── the week's defects, for the floor and the director chain ─────────────────────────────────────────

export const WEEK_MS = 7 * 86_400_000;
export const weekOf = (all: Defect[], at = now()) => all.filter((d) => Date.parse(at) - Date.parse(d.since) <= WEEK_MS);

const minutes = (ms: number) => `${Math.round(ms / 60_000)} min`;

/**
 * `ops chain director mc`'s section: the week's defects by kind and count, then by root with its issue and
 * the minutes it stopped work (gh#509: `held`, how long one held its item, lean-read.ts stopMs; else its own wait). Pure.
 */
export function defectsSection(all: Defect[], at = now(), held: (d: Defect) => number = (d) => d.waited_ms ?? 0): string[] {
  const week = weekOf(all, at);
  const L = [`## Defects this week (gh#461): ${week.length} stop${week.length === 1 ? "" : "s"} for Lannon that weren't real decisions`, ""];
  if (!week.length) return [...L, "(None logged.)"];
  for (const k of DEFECT_KINDS) {
    const ds = week.filter((d) => d.kind === k);
    if (!ds.length) continue;
    const open = ds.filter((d) => !d.ended).length, waited = ds.reduce((s, d) => s + (d.waited_ms ?? 0), 0);
    L.push(`- ${KIND_WORD[k]}: ${ds.length}${open ? ` (${open} still waiting)` : ""}${waited ? ` · ${waitWord(waited)} waited in all` : ""}`);
  }
  const roots = new Map<string, Defect[]>();
  for (const d of week) roots.set(d.sig, [...(roots.get(d.sig) ?? []), d]);
  L.push("", `Mission Control stopped work ${minutes(week.reduce((s, d) => s + held(d), 0))} in all this week (a refused command counts until its item next moved). By root, most first:`);
  for (const [sig, ds] of [...roots].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))) {
    const issue = ds.find((d) => d.issue)?.issue;
    L.push(`- ${ds.length}× ${sig}${issue ? ` · gh#${issue}` : " · not filed yet"} · last ${hm(ds.map((d) => d.since).sort().at(-1)!)} · ${minutes(ds.reduce((s, d) => s + held(d), 0))}`);
  }
  return L;
}

/** A defect as one floor line: who stopped, on what, when, how long, and its issue. Pure. */
export function defectLine(d: Defect, at = now()): { title: string; detail: string } {
  const what = d.kind === "permission" ? `a permission dialog for \`${d.command}\`` : d.kind === "choice" ? `a choice menu (${d.command})` : d.kind === "not-running" ? "not running with unread work; Mission Control woke it" : `a refused \`${d.command}\``;
  const waited = d.ended ? `waited ${waitWord(d.waited_ms)}` : `waiting ${waitWord(Date.parse(at) - Date.parse(d.since))} so far`;
  return { title: `Defect: ${d.title} stopped on ${what}`.slice(0, 200),
    detail: [`${KIND_WORD[d.kind]} at ${hm(d.since)}, ${waited}.`, d.kind === "refusal" && d.message ? `Refused: ${d.message}` : "", d.issue ? `Filed on gh#${d.issue} (${d.sig}).` : "Filed on GitHub at the next beat.", "Not a decision of yours: Mission Control fixes the root."].filter(Boolean).join(" ") };
}
