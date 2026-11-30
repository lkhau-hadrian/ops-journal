"use client";
// The Workshop speed lab (gh#395): one ticket's Workshop alone, in a Profiler, for counting its commits idle and
// timing its agent graph. window.__wk holds each commit (phase, ms, when) and when the graph was first drawn; the
// Profiler reports only in a profiling build (REACT_PROFILE=1, next.config.ts). Client component.
import { Profiler, useEffect } from "react";
import { Workshop } from "./workshop";

type Lab = { commits: { phase: string; ms: number; at: number }[]; graph: number | null };
const lab = (): Lab => ((window as unknown as { __wk?: Lab }).__wk ??= { commits: [], graph: null });

export function WorkshopLab({ ticketKey, size }: { ticketKey: string; size: "page" | "panel" }) {
  useEffect(() => {
    const seen = () => { if (lab().graph === null && document.querySelector(".wk-g .bp-part")) { lab().graph = performance.now(); mo.disconnect(); } };
    const mo = new MutationObserver(seen);
    mo.observe(document.body, { subtree: true, childList: true });
    seen();
    return () => mo.disconnect();
  }, []);
  return (
    <Profiler id="workshop" onRender={(_id, phase, ms, _base, _start, at) => { lab().commits.push({ phase, ms: Math.round(ms * 10) / 10, at: Math.round(at) }); }}>
      <Workshop size={size} ticketKey={ticketKey} />
    </Profiler>
  );
}
