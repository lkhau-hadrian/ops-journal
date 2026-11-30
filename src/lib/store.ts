import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readJson, writeFileAtomic, writeJson } from "./atomic.ts";
import type { Artifact, OpsEvent, Project, Ticket } from "./types.ts";

export const OPS_HOME = process.env.OPS_HOME ?? path.join(os.homedir(), ".ops");
const TICKETS = path.join(OPS_HOME, "tickets");
const ARTIFACTS = path.join(OPS_HOME, "artifacts");
const PROJECTS = path.join(OPS_HOME, "projects.json");
const EVENTS = path.join(OPS_HOME, "events.jsonl");
const SUMMARIES = path.join(OPS_HOME, "summaries");

export function ensureHome() {
  for (const d of [OPS_HOME, TICKETS, ARTIFACTS]) fs.mkdirSync(d, { recursive: true });
  if (!fs.existsSync(PROJECTS)) writeFileAtomic(PROJECTS, "[]\n");
}

export function now() {
  return new Date().toISOString();
}

export function newId(prefix = "") {
  return prefix + Math.random().toString(36).slice(2, 10);
}

// ---------- projects ----------
export function listProjects(): Project[] {
  ensureHome();
  return (JSON.parse(fs.readFileSync(PROJECTS, "utf8")) as Project[]).map((p) => ({ ...p, agreements: p.agreements ?? [], glossary: p.glossary ?? [] }));
}
export function updateProject(id: string, fn: (p: Project) => void): Project | undefined {
  const all = listProjects();
  const p = all.find((x) => x.id === id);
  if (!p) return;
  fn(p);
  saveProjects(all);
  return p;
}
export function saveProjects(p: Project[]) {
  ensureHome();
  writeJson(PROJECTS, p);
}
const PALETTE = ["#2438ff", "#ff4d00", "#00a86b", "#b400ff", "#e0a800", "#ff2d7a", "#00a3c4", "#6b4f00"];
export function createProject(name: string, opts: { color?: string; repo?: string; jira?: Project["jira"] } = {}): Project {
  const all = listProjects();
  const existing = all.find((p) => p.name.toLowerCase() === name.toLowerCase());
  if (existing) {
    // Re-running create with --repo repoints an existing project (e.g. after moving the store to a new machine).
    if (opts.repo && opts.repo !== existing.repo) {
      existing.repo = opts.repo;
      saveProjects(all);
      logEvent({ ts: now(), type: "project.repoint", project_id: existing.id, data: { name, repo: opts.repo } });
    }
    if (opts.jira && JSON.stringify(opts.jira) !== JSON.stringify(existing.jira)) {
      existing.jira = opts.jira;
      saveProjects(all);
      logEvent({ ts: now(), type: "project.repoint", project_id: existing.id, data: { name, jira: opts.jira } });
    }
    return existing;
  }
  const project: Project = {
    id: newId("p_"),
    name,
    color: opts.color ?? PALETTE[all.length % PALETTE.length],
    repo: opts.repo,
    jira: opts.jira,
    created_at: now(),
    agreements: [],
    glossary: [],
  };
  saveProjects([...all, project]);
  logEvent({ ts: project.created_at, type: "project.create", project_id: project.id, data: { name } });
  return project;
}
export function findProject(ref: string): Project | undefined {
  const all = listProjects();
  return all.find((p) => p.id === ref) ?? all.find((p) => p.name.toLowerCase() === ref.toLowerCase());
}

// ---------- tickets ----------
function ticketPath(id: string) {
  return path.join(TICKETS, `${id}.json`);
}
const unreadable = new Set<string>(); // ticket files already logged as not parsing, so the log says it once
export function listTickets(): Ticket[] {
  ensureHome();
  const out: Ticket[] = [];
  for (const f of fs.readdirSync(TICKETS).filter((x) => x.endsWith(".json"))) {
    // One bad file (a writer halfway through it, or a broken one) skips that ticket for this
    // read instead of failing every page that lists tickets. readJson reads it again once first.
    try { out.push(normalize(readJson<Ticket>(path.join(TICKETS, f)))); unreadable.delete(f); } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") continue; // removed since the listing
      if (!unreadable.has(f)) { unreadable.add(f); console.error(`store: skipping ticket file ${f}: ${(e as Error).message}`); }
    }
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}
// tickets written before a field existed get defaults on read
function normalize(t: Ticket): Ticket {
  t.prs ??= []; t.changelog ??= []; t.flags ??= []; t.waiting_on ??= []; t.artifacts ??= []; t.aliases ??= []; t.star ??= null;
  return t;
}
export function getTicket(ref: string): Ticket | undefined {
  ensureHome();
  const id = normalizeId(ref);
  if (fs.existsSync(ticketPath(id))) return normalize(JSON.parse(fs.readFileSync(ticketPath(id), "utf8")));
  // alias lookup (PROJ-123, gh#42)
  return listTickets().find((t) => t.aliases.some((a) => a.toLowerCase() === ref.toLowerCase()));
}
export function saveTicket(t: Ticket) {
  ensureHome();
  writeJson(ticketPath(t.id), t);
}
export function normalizeId(ref: string) {
  const n = ref.replace(/^(ticket|task|#)\s*/i, "").trim();
  return /^\d+$/.test(n) ? n.padStart(3, "0") : n;
}
export function nextTicketId(): string {
  const nums = listTickets()
    .map((t) => parseInt(t.id, 10))
    .filter((n) => !Number.isNaN(n));
  return String((nums.length ? Math.max(...nums) : 0) + 1).padStart(3, "0");
}
export function createTicket(input: {
  title: string;
  situation?: string;
  project?: string;
  aliases?: string[];
  source?: Ticket["source"];
  priority?: Ticket["priority"];
  urgency?: Ticket["urgency"];
  resources?: string[];
  notes?: string[];
}): Ticket {
  const project = input.project ? (findProject(input.project) ?? createProject(input.project)) : null;
  const t: Ticket = {
    id: nextTicketId(),
    title: input.title,
    aliases: input.aliases ?? [],
    source: input.source ?? "self",
    project_id: project?.id ?? null,
    status: "open",
    priority: input.priority ?? null,
    urgency: input.urgency ?? null,
    context: { situation: input.situation ?? "", notes: input.notes ?? [], resources: input.resources ?? [] },
    artifacts: [],
    segments: [],
    journal: [],
    prs: [],
    changelog: [],
    flags: [],
    where_we_are: null,
    waiting_on: [],
    star: null,
    created_at: now(),
    closed_at: null,
    last_heartbeat_at: null,
  };
  saveTicket(t);
  logEvent({ ts: t.created_at, type: "ticket.create", ticket_id: t.id, data: { title: t.title } });
  return t;
}
/** Every live session on a ticket: one per window or conversation, as many as are open. */
export function runningSegments(t: Ticket) {
  return t.segments.filter((s) => s.ended_at === null);
}
/** The open window a running session on a loop seat holds (its segment's seat_id), newest first: a seat that lost its record takes it back (gh#408). */
export function liveSeatSurface(seatId: string, open: Set<string>, tickets = listTickets()): string | null {
  return tickets.flatMap(runningSegments).filter((g) => g.seat_id === seatId && !!g.surface_id && open.has(g.surface_id)).sort((a, b) => b.started_at.localeCompare(a.started_at))[0]?.surface_id ?? null;
}
/** The most recently started live session, for callers that show one (the badge, focus). */
export function runningSegment(t: Ticket) {
  return runningSegments(t).sort((a, b) => b.started_at.localeCompare(a.started_at))[0] ?? null;
}
export function runningTickets(): Ticket[] {
  return listTickets().filter((t) => runningSegment(t));
}

// ---------- artifacts ----------
export function artifactDir(ticketId: string) {
  const d = path.join(ARTIFACTS, ticketId);
  fs.mkdirSync(d, { recursive: true });
  return d;
}
export function addArtifact(t: Ticket, a: Omit<Artifact, "id" | "added_at"> & { copyFrom?: string }): Artifact {
  const art: Artifact = { id: newId("a_"), added_at: now(), kind: a.kind, label: a.label, url: a.url, text: a.text };
  if (a.copyFrom) {
    const dest = path.join(artifactDir(t.id), path.basename(a.copyFrom));
    fs.copyFileSync(a.copyFrom, dest);
    art.path = path.basename(dest);
  } else if (a.path) art.path = a.path;
  t.artifacts.push(art);
  saveTicket(t);
  logEvent({ ts: art.added_at, type: "artifact.add", ticket_id: t.id, data: { kind: a.kind, label: a.label } });
  return art;
}

// ---------- bubble previews (per Claude session) ----------
export type SummaryMap = Record<string, { text: string; at: string }>;
export function readSummaries(sessionId: string): SummaryMap {
  const f = path.join(SUMMARIES, sessionId + ".json");
  try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return {}; }
}
export function writeSummaries(sessionId: string, m: SummaryMap) {
  fs.mkdirSync(SUMMARIES, { recursive: true });
  writeJson(path.join(SUMMARIES, sessionId + ".json"), m);
}

// ---------- events ----------
export function logEvent(e: OpsEvent) {
  ensureHome();
  fs.appendFileSync(EVENTS, JSON.stringify(e) + "\n");
}
export function readEvents(): OpsEvent[] {
  ensureHome();
  if (!fs.existsSync(EVENTS)) return [];
  return fs
    .readFileSync(EVENTS, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}
