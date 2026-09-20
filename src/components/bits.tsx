"use client";
import type { LoopStep } from "@/lib/types";
export function Pill({ children, kind = "" }: { children: React.ReactNode; kind?: "" | "ink" | "red" | "amber" | "green" | "violet" }) { return <span className={`pill ${kind}`}>{children}</span>; }
export function StagePill({ step, blocked }: { step: LoopStep; blocked?: boolean }) {
  return <Pill kind={blocked ? "amber" : step === "review" ? "violet" : step === "merge" || step === "done" ? "green" : ""}>{blocked ? `blocked · ${step}` : step}</Pill>;
}
export function Topbar({ left, right }: { left: React.ReactNode; right?: React.ReactNode }) {
  return <div className="flex h-11 shrink-0 items-center justify-between border-b border-line bg-bg px-5"><div className="flex min-w-0 items-center gap-3">{left}</div><div className="flex items-center gap-2">{right}</div></div>;
}
export function Stat({ k, v, tone }: { k: string; v: React.ReactNode; tone?: string }) {
  return <div className="flex flex-col gap-0.5 border-r border-line-soft px-3 py-2.5 last:border-0"><span className="lbl">{k}</span><span className="num text-[18px] font-semibold leading-none" style={{ color: tone }}>{v}</span></div>;
}
