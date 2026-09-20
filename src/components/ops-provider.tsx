"use client";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { Project, Ticket } from "@/lib/types";
export type State = { projects: Project[]; tickets: Ticket[]; now: string };
type Ctx = { state: State; now: number; refresh: () => Promise<void>; act: (id: string, action: string, extra?: Record<string, unknown>) => Promise<void>; project: (body: Record<string, unknown>) => Promise<void>; projectOf: Record<string, Project>; collapsed: boolean; setCollapsed: (v: boolean) => void };
const C = createContext<Ctx | null>(null);
export function useOps() { const c = useContext(C); if (!c) throw new Error("useOps outside provider"); return c; }

export function OpsProvider({ initial, children }: { initial: State; children: React.ReactNode }) {
  const [state, setState] = useState<State>(initial);
  const [now, setNow] = useState(() => +new Date(initial.now));
  const [collapsed, setCollapsedState] = useState(false);
  useEffect(() => { const id = setTimeout(() => { try { setCollapsedState(localStorage.getItem("ops.sidebar") === "0"); } catch {} }, 0); return () => clearTimeout(id); }, []);
  const setCollapsed = useCallback((v: boolean) => { setCollapsedState(v); try { localStorage.setItem("ops.sidebar", v ? "0" : "1"); } catch {} }, []);
  const refresh = useCallback(async () => { const r = await fetch("/api/state", { cache: "no-store" }); if (r.ok) setState(await r.json()); }, []);
  useEffect(() => { const a = setInterval(refresh, 8000); const b = setInterval(() => setNow(Date.now()), 1000); return () => { clearInterval(a); clearInterval(b); }; }, [refresh]);
  const act = useCallback(async (id: string, action: string, extra: Record<string, unknown> = {}) => { await fetch(`/api/tickets/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, ...extra }) }); await refresh(); }, [refresh]);
  const project = useCallback(async (body: Record<string, unknown>) => { await fetch("/api/projects", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); await refresh(); }, [refresh]);
  const projectOf = useMemo(() => Object.fromEntries(state.projects.map((p) => [p.id, p])), [state.projects]);
  const value = useMemo(() => ({ state, now, refresh, act, project, projectOf, collapsed, setCollapsed }), [state, now, refresh, act, project, projectOf, collapsed, setCollapsed]);
  return <C.Provider value={value}>{children}</C.Provider>;
}
