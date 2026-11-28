"use client";
// A real ticket on the stage map: sessions open real terminals, the manager agent runs
// for real, and decisions on its proposals are saved. The map itself is the lab's.
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { StageMap, type Live } from "./stage-map";
import type { LabTicket } from "@v2/lib/lab-ticket";
import { pageIsStale } from "@v2/lib/app-version";

export function LiveMap({ ticket, dept, proposals, managerSession }: { ticket: LabTicket; dept: string; proposals: Live["proposals"]; managerSession: Live["managerSession"] }) {
  const router = useRouter();
  // Keep the map current while anything is moving: agents working, waiting on you or in
  // review, or a live session. Re-reads the page's data in place; nothing you've opened closes.
  const moving = ticket.stations.some((s) => s.crew) || ticket.dots.some((d) => d.live);
  // Just started a task lead: look every 3s until it's live, so its chat opens without a reload.
  const [starting, setStarting] = useState(false);
  useEffect(() => {
    if (!starting) return;
    if (managerSession?.live) { const t = window.setTimeout(() => setStarting(false), 0); return () => window.clearTimeout(t); }
    const t = window.setInterval(() => { if (!pageIsStale()) router.refresh(); }, 3000);
    const stop = window.setTimeout(() => setStarting(false), 90_000);
    return () => { window.clearInterval(t); window.clearTimeout(stop); };
  }, [starting, managerSession?.live, router]);
  // Not once a newer version serves (gh#189): Next would turn the refresh into a full reload; he updates from the header.
  useEffect(() => {
    if (!moving) return;
    const t = window.setInterval(() => { if (document.visibilityState === "visible" && !pageIsStale()) router.refresh(); }, 15_000);
    return () => window.clearInterval(t);
  }, [moving, router]);
  const post = async (url: string, body: unknown) => {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(b.error ?? `HTTP ${r.status}`);
    return b;
  };
  const live: Live = {
    proposals,
    managerSession,
    handToAgent: async (subtask) => {
      try { const b = await post(`/api/crew/${ticket.key}`, { action: "hand", subtask }); router.refresh(); return `${b.worker?.name ?? "An agent"} is on ${subtask} · its terminal opened on its own branch`; }
      catch (e) { return `Couldn't hand it off: ${(e as Error).message}`; }
    },
    crewTell: async (agent, text) => {
      try { await post(`/api/crew/${ticket.key}`, { action: "tell", agent, text }); router.refresh(); return "Sent · it's working on it again"; }
      catch (e) { return `Not sent: ${(e as Error).message}`; }
    },
    crewAct: async (agent, action) => {
      try { const b = await post(`/api/crew/${ticket.key}`, { action, agent }); router.refresh(); return action === "merge" ? `Merged ${b.merged} into ${b.into} · not pushed` : "Stopped · its branch stays"; }
      catch (e) { return `Couldn't ${action} it: ${(e as Error).message}`; }
    },
    resumeManager: async () => {
      const m = managerSession; if (!m) return "No earlier task lead to reopen";
      try { const b = await post("/api/resume", { ticket: m.ticketId, segment: m.segmentId }); router.refresh(); return b.already_open ? "The task lead is open" : "Reopening the task lead where it left off · its chat opens here in a few seconds"; }
      catch (e) { return `Couldn't reopen the task lead: ${(e as Error).message}`; }
    },
    openManager: async () => {
      try { const b = await post("/api/launch", { key: ticket.key, manager: true }); setStarting(true); router.refresh(); return b.already_open ? "The task lead is open · its chat is here" : "The task lead is reading the whole ticket · its chat opens here in a moment"; }
      catch (e) { return `Couldn't open the task lead: ${(e as Error).message}`; }
    },
    launch: async (key, general) => {
      try { const b = await post("/api/launch", { key, general }); router.refresh(); return `Terminal open in ${String(b.cwd).split("/").pop()} · ${general ? "general session" : `on ${b.subtask ?? key}`}`; }
      catch (e) { return `Couldn't open a terminal: ${(e as Error).message}`; }
    },
    runManager: async () => {
      try { const b = await post(`/api/manager/${dept}/${ticket.key}`, { action: "run" }); router.refresh(); return b.placed || b.proposed ? `Placed ${b.placed} session${b.placed === 1 ? "" : "s"}${b.proposed ? ` · proposed ${b.proposed} new step${b.proposed === 1 ? "" : "s"}` : ""}` : "Nothing to place yet: a session needs a few exchanges first"; }
      catch (e) { return `The task lead couldn't place them: ${(e as Error).message}`; }
    },
    accept: async (id) => { await post(`/api/manager/${dept}/${ticket.key}`, { action: "accept", proposal: id }); router.refresh(); },
    dismiss: async (id) => { await post(`/api/manager/${dept}/${ticket.key}`, { action: "dismiss", proposal: id }); router.refresh(); },
  };
  return <StageMap key={ticket.key} ticket={ticket} live={live} />;
}
