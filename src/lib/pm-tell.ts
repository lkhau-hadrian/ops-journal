// The tell, flagged (gh#399): a project manager's seat (OPS_ROLE=pm) that builds instead of running
// the floor. From 25 to 28 Nov the 292 PM built 56 of the 80 V2 memo items with Agent-tool subagents
// in its own session; the floor never saw it. The playbook's rule r_oi1t27g9 (a PM never builds) is
// the policy: this only flags. Each beat reads what each PM's transcript gained since the last one
// and keeps two kinds of tell: an Agent-tool subagent sent to build (a Build/Fix/Rebase… task, or one
// told to commit, push or open a PR), and code the PM wrote itself (Edit or Write in a repo worktree,
// or git commit/push). Each new one goes once a day per PM and kind to its director's inbox, and
// `ops chain director|vp` lists the last week's. ~/.ops/pm-tells.json holds the offsets and tells.
// tellsIn is pure; the rest is server only.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeJson } from "./atomic.ts";
import { OPS_HOME, now } from "./store.ts";
import { ptDay } from "./outside.ts";

const ptTime = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/Los_Angeles" });

export type Tell = { at: string; kind: "agent" | "code"; what: string };
export type Flag = Tell & { epic: string; dept: string | null; told?: string };
type State = { read: Record<string, { off: number }>; flags: Flag[] };

export const PM_RULE = "r_oi1t27g9";
const READS_ONLY = /^(Explore|Plan|claude-code-guide|statusline-setup)$/;
const BUILD_TASK = /^(build|fix|rebase|resume|merge|implement|add|cleanup|v2\b)/i;
const BUILD_ASK = /\b(git (commit|push|rebase)|gh pr (create|merge)|open (a |the )?(pull request|PR)\b|push (it|the branch|your branch))/i;
const GIT_WRITE = /\bgit\b(?:\s+-C\s+\S+|\s+-c\s+\S+)*\s+(commit|push)\b/;
const EDITS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

/** The tells in a PM's transcript lines (Claude Code's JSONL), its own turns only (a subagent's are its sidechain). `inRepo`: a file is in a repo worktree. */
export function tellsIn(lines: string[], inRepo: (file: string) => boolean): Tell[] {
  const out: Tell[] = [];
  for (const raw of lines) {
    if (!raw.includes('"tool_use"')) continue;
    let j: { type?: string; timestamp?: string; isSidechain?: boolean; message?: { content?: unknown } };
    try { j = JSON.parse(raw); } catch { continue; }
    if (j.type !== "assistant" || j.isSidechain || !j.timestamp || !Array.isArray(j.message?.content)) continue;
    for (const p of j.message.content as { type?: string; name?: string; input?: Record<string, unknown> }[]) {
      if (p.type !== "tool_use" || !p.input) continue;
      const i = p.input, s = (k: string) => (typeof i[k] === "string" ? (i[k] as string) : "");
      if ((p.name === "Agent" || p.name === "Task") && !READS_ONLY.test(s("subagent_type")) && (BUILD_TASK.test(s("description")) || BUILD_ASK.test(s("prompt")) || i.isolation === "worktree"))
        out.push({ at: j.timestamp, kind: "agent", what: s("description") || s("prompt").slice(0, 80) });
      else if (p.name && EDITS.has(p.name) && inRepo(s("file_path") || s("notebook_path"))) out.push({ at: j.timestamp, kind: "code", what: s("file_path") || s("notebook_path") });
      else if (p.name === "Bash" && GIT_WRITE.test(s("command"))) out.push({ at: j.timestamp, kind: "code", what: gitWhat(s("command")) });
    }
  }
  return out;
}

/** A git write as a few words, never the command itself (it can carry a secret): "git push in litt-entapps-746-s1". */
function gitWhat(cmd: string): string {
  const verb = cmd.match(GIT_WRITE)![1];
  const where = cmd.match(/\bgit\s+-C\s+(\S+)/)?.[1] ?? cmd.match(/\bcd\s+(\S+)/)?.[1];
  const dir = where?.replace(/["']/g, "");
  return `git ${verb}${dir ? ` in ${dir.match(/\/repos\/([^/]+)/)?.[1] ?? path.basename(dir)}` : ""}`;
}

// ── a file in a repo worktree: inside a git checkout, and not Mission Control's own files or scratch ──
const NOT_CODE = () => [OPS_HOME, path.join(os.homedir(), ".claude"), "/tmp", "/private/", "/var/folders"];
const gitDirs = new Map<string, boolean>();
export function inRepoWorktree(file: string): boolean {
  if (!file || !path.isAbsolute(file) || NOT_CODE().some((d) => file.startsWith(d))) return false;
  for (let d = path.dirname(file); d !== path.dirname(d); d = path.dirname(d)) {
    if (!gitDirs.has(d)) gitDirs.set(d, fs.existsSync(path.join(d, ".git")));
    if (gitDirs.get(d)) return true;
  }
  return false;
}

const FILE = () => path.join(OPS_HOME, "pm-tells.json");
const KEEP_MS = 14 * 86_400_000;
export function readTells(): State {
  try { const s = JSON.parse(fs.readFileSync(FILE(), "utf8")) as State; return { read: s.read ?? {}, flags: s.flags ?? [] }; } catch { return { read: {}, flags: [] }; }
}

/** What a transcript gained since `off`: its whole new lines, and where the next read starts. */
function appended(ref: string, off: number): { lines: string[]; off: number } {
  let size: number;
  try { size = fs.statSync(ref).size; } catch { return { lines: [], off }; }
  if (size < off) off = 0; // rewritten: read again
  if (size === off) return { lines: [], off };
  const fd = fs.openSync(ref, "r");
  try {
    const buf = Buffer.alloc(size - off);
    fs.readSync(fd, buf, 0, buf.length, off);
    const text = buf.toString("utf8"), cut = text.lastIndexOf("\n");
    if (cut < 0) return { lines: [], off };
    return { lines: text.slice(0, cut).split("\n"), off: off + Buffer.byteLength(text.slice(0, cut + 1)) };
  } finally { fs.closeSync(fd); }
}

export type PmSeat = { epic: string; ref: string };
export type TellIO = {
  /** Every PM seat's transcript (segments with role pm), and the department its epic is in. */
  pms: PmSeat[]; deptOf: (epic: string) => string | null;
  /** To a director's inbox (inbox.ts post): true when it's there. */
  post: (seat: string, m: { kind: string; key: string; text: string }) => boolean;
  inRepo?: (file: string) => boolean; at?: string;
};

/** One beat: read each PM transcript's new lines, keep their tells, and tell each director once a day per PM and kind. Returns what it told. */
export function beatPmTells(io: TellIO): string[] {
  const st = readTells(), at = io.at ?? now(), inRepo = io.inRepo ?? inRepoWorktree;
  const seen = new Set(st.flags.map((f) => `${f.at}|${f.kind}|${f.what}`));
  for (const { epic, ref } of io.pms) {
    const r = appended(ref, st.read[ref]?.off ?? 0);
    st.read[ref] = { off: r.off };
    for (const t of tellsIn(r.lines, inRepo)) {
      const k = `${t.at}|${t.kind}|${t.what}`;
      if (!seen.has(k)) { seen.add(k); st.flags.push({ ...t, epic, dept: io.deptOf(epic) }); }
    }
  }
  st.flags = st.flags.filter((f) => Date.parse(at) - Date.parse(f.at) < KEEP_MS);
  // Only a tell from the last day is said; older ones are kept for the chain's picture.
  const told: string[] = [];
  const fresh = st.flags.filter((f) => !f.told && f.dept && Date.parse(at) - Date.parse(f.at) < 86_400_000);
  const groups = new Map<string, Flag[]>();
  const groupOf = (f: Flag) => `${f.dept}|${f.epic}|${f.kind}|${ptDay(f.at)}`;
  const said = new Set(st.flags.filter((f) => f.told).map(groupOf));
  for (const f of fresh) { const g = groupOf(f); (groups.get(g) ?? groups.set(g, []).get(g)!).push(f); }
  for (const [g, fs_] of groups) {
    // Once a day per PM and kind: later ones that day join the list ops chain shows, without another message.
    if (said.has(g)) { for (const f of fs_) f.told = at; continue; }
    const [dept, epic, kind, day] = g.split("|");
    const text = [`[From Mission Control · the floor · not Lannon] Flag, not a block: the ${epic} project manager ${kind === "agent" ? `sent ${fs_.length} Agent-tool subagent${fs_.length === 1 ? "" : "s"} to build` : `wrote code itself (${fs_.length} time${fs_.length === 1 ? "" : "s"})`} on ${day}, outside the floor.`,
      ...fs_.slice(0, 8).map((f) => `- ${ptTime(f.at)} PT · ${f.what}`), ...(fs_.length > 8 ? [`- and ${fs_.length - 8} more`] : []),
      `Lannon's playbook rule ${PM_RULE}: a project manager never builds; the work goes through ops kickoff, a Planner and a task lead, so the floor counts it. Raise it with that PM, and name it in your report. The week's list: ops chain director ${dept}.`].join("\n");
    if (io.post(`director.${dept}`, { kind: "pm-builds", key: `pm-builds:${epic}:${kind}:${day}`, text })) {
      for (const f of fs_) f.told = at;
      told.push(`${epic} ${kind} ×${fs_.length} → director.${dept}`);
    }
  }
  fs.mkdirSync(path.dirname(FILE()), { recursive: true });
  writeJson(FILE(), st);
  return told;
}

/** The last week's tells for a department (or every one), one line per PM, kind and day, for ops chain. */
export function tellLines(dept: string | null, at = now(), st = readTells()): string[] {
  const week = st.flags.filter((f) => (!dept || f.dept === dept) && Date.parse(at) - Date.parse(f.at) < 7 * 86_400_000);
  const groups = new Map<string, Flag[]>();
  for (const f of week) { const g = `${f.epic}|${f.kind}|${ptDay(f.at)}`; (groups.get(g) ?? groups.set(g, []).get(g)!).push(f); }
  return [...groups].sort(([a], [b]) => b.split("|")[2].localeCompare(a.split("|")[2])).map(([g, l]) => {
    const [epic, kind, day] = g.split("|");
    return `- ${day} · ${epic} project manager · ${kind === "agent" ? `${l.length} Agent-tool builder${l.length === 1 ? "" : "s"}` : `${l.length} code write${l.length === 1 ? "" : "s"}`}: ${[...new Set(l.map((f) => kind === "agent" ? f.what : f.what.replace(/^.*\/repos\//, "")))].slice(0, 4).join("; ")}${l.length > 4 ? "…" : ""}`;
  });
}
