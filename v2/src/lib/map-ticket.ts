// A real Jira ticket in the stage map's shape. Same rules as the lab: days are offsets
// from today, requirements sit in Needs, each sub-task in the row the manager agent chose,
// and every session on the one station it worked on, in the General strip when it fits no
// one step, or unplaced while the manager hasn't decided. Server only.
import { readManager, guessStage, type ManagerState } from "@/lib/manager";
import { holder, readCrew, type Worker } from "@/lib/crew";
import { REPORTS } from "@/lib/report";
import { repoSlug, shippedFor } from "@/lib/shipped";
import { listProjects } from "@/lib/store";
import { OPS_HOME, listTickets } from "@/lib/store";
import fs from "node:fs";
import path from "node:path";
import { STAGES, type Crew, type Dot, type LabTicket, type Station } from "./lab-ticket";
import { placeSteps } from "./canvas";
import type { Lifecycle } from "./lifecycle";

const DAY = 86_400_000;
const dayMs = (s: string) => Date.parse(s.slice(0, 10) + "T00:00:00Z");

export type MapTicket = { ticket: LabTicket; proposals: { id: string; stationId: string; from: string; why: string }[]; manager: ManagerState; managerSession: { segmentId: string; ticketId: string; label: string; live: boolean; start: string } | null };

export function mapTicket(lc: Lifecycle, now = Date.now()): MapTicket {
  const t = lc.task;
  const m = readManager(t.key);
  const today = dayMs(new Date(now).toISOString());
  const off = (ms: number) => Math.round((ms - today) / DAY);
  const start = t.actualStart ? dayMs(t.actualStart) : lc.created ? dayMs(lc.created) : today;
  const due = t.planEnd ? dayMs(t.planEnd) : today + 14 * DAY;
  const steps = lc.steps.filter((s) => s.key);

  // Dates: done > target > spread over the time left, the same rule as the canvas.
  const at = new Map(placeSteps([...steps].sort((a, b) => a.order - b.order), start, due, today).map((p) => [p.step.key, p.at]));
  // The crew: who holds each sub-task right now, from the agents' own file.
  const crew = readCrew(t.key);
  const badge = (w: Worker): Crew => ({
    who: "agent", name: w.name, id: w.id, branch: w.branch,
    state: w.state === "needs-you" ? "needs-you" : w.state === "review" ? "review" : w.state === "changes" ? "changes" : w.state === "approved" ? "approved" : "working",
    note: w.state === "review" ? `${crew.workers.find((r) => r.for === w.id && r.state === "working")?.name ?? "A reviewer"} is reviewing it` : w.state === "approved" ? w.verdict?.why : w.summary,
    question: w.question, verdict: w.verdict,
  });
  // Delivery reports on each sub-task, newest first: what "done" looks like.
  const reportsOf = (sub: string) => {
    const dir = path.join(REPORTS, sub);
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter((id) => fs.existsSync(path.join(dir, id, "report.json"))).map((id) => {
      const { input, meta } = JSON.parse(fs.readFileSync(path.join(dir, id, "report.json"), "utf8"));
      // The worker's own session, so the card can show how it did the work.
      const wid = id.split("-")[0];
      const seg = wid.startsWith("w_") ? listTickets().flatMap((x) => x.segments.filter((g) => g.worker_id === wid).map((g) => ({ ticketId: x.id, segmentId: g.id }))).at(-1) : undefined;
      return { id, title: input.title as string, outcome: input.outcome as string, agent: meta.agent as string, at: meta.at as string, url: `/api/report/${sub}/${id}/index.html`, ...(seg ? { conversation: seg } : {}) };
    }).sort((a, b) => b.at.localeCompare(a.at));
  };
  // Files sessions made on this ticket (~/.ops/artifacts/<MC ticket>/): notes, drafts, test
  // results, screenshots. Each goes on the sub-task whose session wrote it; the rest show on
  // the one sub-task with live work, or on the ticket's files list.
  const fileList = (() => {
    const tickets = [...new Set(lc.steps.flatMap((st) => st.sessions.map((x) => x.ticketId)))];
    const out: { name: string; url: string; at: string; kind: "note" | "image" | "data"; ms: number; ticket: string }[] = [];
    for (const tid of tickets) {
      const root = path.join(OPS_HOME, "artifacts", tid);
      const walk = (dir: string) => { if (!fs.existsSync(dir)) return; for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.name.startsWith(".")) continue;
        const f = path.join(dir, e.name);
        if (e.isDirectory()) { walk(f); continue; }
        const ext = path.extname(e.name).toLowerCase();
        const kind = ext === ".md" ? "note" : [".png", ".jpg", ".jpeg", ".webp"].includes(ext) ? "image" : [".txt", ".csv", ".json"].includes(ext) ? "data" : null;
        if (!kind) continue;
        const rel = path.relative(root, f);
        const ms = fs.statSync(f).mtimeMs;
        out.push({ name: rel, url: `/api/files/${tid}/${rel.split(path.sep).map(encodeURIComponent).join("/")}`, at: new Date(ms).toISOString(), kind, ms, ticket: tid });
      } };
      walk(root);
    }
    return out.sort((a, b) => b.ms - a.ms);
  })();
  // Which sub-task a file belongs to: the sub-task of the session that was live when it was written.
  const fileHome = (f: { ms: number; ticket: string }) => {
    for (const st of lc.steps) for (const x of st.sessions) {
      if (x.ticketId !== f.ticket) continue;
      const a = Date.parse(x.start), z = x.end ? Date.parse(x.end) : Date.now();
      if (f.ms >= a - 60_000 && f.ms <= z + 60_000) return st.key || m.placements.find((p) => p.segmentId === x.segmentId)?.home || null;
    }
    return null;
  };
  const filesBy = new Map<string, typeof fileList>();
  for (const f of fileList) { const h = fileHome(f); if (h) filesBy.set(h, [...(filesBy.get(h) ?? []), f]); }
  const stations: Station[] = steps.map((s) => {
    const d = off(at.get(s.key) ?? today);
    const began = s.started ? off(dayMs(s.started)) : d;
    return {
      id: s.key, key: s.key, title: s.title, kind: s.requirement ? "requirement" : "subtask",
      line: s.requirement ? "needs" : m.stages[s.key] ?? guessStage(s.title, false),
      status: s.status, start: s.requirement ? d : Math.min(began, d), end: d,
      ...(() => { const h = holder(crew, s.key); return h ? { crew: badge(h) } : {}; })(),
      ...(() => { const r = reportsOf(s.key); return r.length ? { reports: r } : {}; })(),
      ...(() => { const f = filesBy.get(s.key); return f?.length ? { files: f.slice(0, 12).map(({ name, url, at, kind }) => ({ name, url, at, kind })) } : {}; })(),
    };
  });

  // Proposals the manager made and you haven't decided on yet: dashed stations.
  const open = m.proposals.filter((p) => !m.dismissed.includes(p.id) && !stations.some((s) => s.id === `prop:${p.id}`));
  for (const p of open) stations.push({ id: `prop:${p.id}`, key: "new", title: p.title, kind: p.kind, line: p.kind === "requirement" ? "needs" : p.stage, status: "todo", start: 1, end: 1 });

  // Sessions: on their sub-task, else where the manager placed them, else unplaced.
  const placement = new Map(m.placements.map((p) => [p.segmentId, p.home]));
  const reason = new Map(m.placements.map((p) => [p.segmentId, p.why]));
  const dots: Dot[] = [];
  let manager: MapTicket["managerSession"] = null;
  for (const st of lc.steps) for (const s of st.sessions) {
    // The manager's window is about the whole ticket: it goes on the Manager button, not the map.
    if (s.manager) { if (!manager || s.start > manager.start) manager = { segmentId: s.segmentId, ticketId: s.ticketId, label: s.label, live: s.running, start: s.start }; continue; }
    const placed = placement.get(s.segmentId);
    const home = st.key ? st.key : placed && placed !== "general" ? (placed.startsWith("proposal:") ? `prop:${placed.slice(9)}` : placed) : null;
    const startMs = Date.parse(s.start);
    // Who this square is: an agent by its name and job, or one of Lannon's own sessions.
    const agent = s.workerId ? crew.workers.find((w) => w.id === s.workerId) : undefined;
    const DOING: Record<string, string> = { working: "working", "needs-you": "needs you", review: "in review", changes: "fixing notes", approved: "approved", merged: w0(agent), closed: "done", stopped: "stopped", finished: "done" };
    function w0(a?: Worker) { return a?.pr ? `PR #${a.pr.number} open` : "merged"; }
    const who = agent
      ? { name: agent.name, role: agent.role, doing: agent.role === "reviewer" ? (agent.state === "working" ? "reviewing" : "review done") : DOING[agent.state] ?? agent.state, active: ["working", "needs-you", "changes"].includes(agent.state) || (agent.role === "reviewer" && agent.state === "working") }
      : { name: `Session ${s.label.split("-").pop()}`, role: "you" as const, doing: s.running ? "live" : "", active: s.running }; // "Session B": the ticket prefix is redundant on its own map
    dots.push({
      who,
      id: s.segmentId, kind: "session", label: s.label, text: `${s.repo ?? "session"}${s.branch ? ` · ${s.branch}` : ""}`, why: !st.key ? reason.get(s.segmentId) : undefined, ticketId: s.ticketId,
      day: off(dayMs(s.start)), hour: (startMs - dayMs(s.start)) / 3_600_000, minutes: s.activeMin, live: s.running,
      touches: home ? [home] : [], home: placed === "general" ? "general" : home,
    });
  }
  // What shipped: PRs naming the ticket or a sub-task, from the repos its sessions worked in.
  const repos = [...new Set([
    ...lc.steps.flatMap((st) => st.sessions.map((x) => listTickets().find((tk) => tk.id === x.ticketId)?.project_id)).filter(Boolean).map((pid) => listProjects().find((p) => p.id === pid)?.repo),
  ].filter((r): r is string => !!r && fs.existsSync(r)).map(repoSlug).filter((r): r is string => !!r))];
  // A sub-task split out to its own ticket ships there, not here.
  const shipped = shippedFor(repos, [t.key, ...steps.filter((x) => !x.splitTo).map((x) => x.key)]).map((p) => ({ number: p.number, title: p.title, url: p.url, state: p.state as "merged" | "open", day: off(dayMs(p.at)), key: p.key }));
  return {
    ticket: { key: t.key, title: t.title, started: off(start), due: off(due), lines: STAGES, stations, dots, history: crew.log.slice(-60), shipped },
    proposals: open.map((p) => ({ id: p.id, stationId: `prop:${p.id}`, from: p.from, why: p.why })),
    manager: m,
    managerSession: manager,
  };
}
