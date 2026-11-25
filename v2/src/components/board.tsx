"use client";
// A department's Gantt: the V1 tracker. One click opens its side panel, as in LITT; a
// double click (or the panel's "Open its sub-task map") goes to the ticket's map.
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";
import { Tracker } from "@/components/pm/tracker";
import type { SourceId } from "@/lib/pm/sources";
import { deptName } from "@v2/lib/depts";
import { LeadButton } from "./lead";
import { ReportOn } from "./report-on";

export function DeptBoard({ dept, source }: { dept: string; source: SourceId }) {
  const router = useRouter();
  const name = deptName(dept);
  // ?focus=ENTAPPS-99 (from the flow map's "Open the Gantt here"): scroll to that row and
  // light it for a moment, so the eye lands on the right bar.
  const focus = useSearchParams().get("focus");
  useEffect(() => {
    if (!focus) return;
    let tries = 0;
    const t = window.setInterval(() => {
      const el = document.querySelector<HTMLElement>(`.track[data-key="${CSS.escape(focus)}"]`) ?? document.querySelector<HTMLElement>(`[data-key="${CSS.escape(focus)}"]`);
      if (el) { el.scrollIntoView({ block: "center", behavior: "smooth" }); el.classList.add("pm-focus"); window.setTimeout(() => el.classList.remove("pm-focus"), 3200); window.clearInterval(t); }
      else if (++tries > 40) window.clearInterval(t);
    }, 150);
    return () => window.clearInterval(t);
  }, [focus]);
  return (
    <>
      <div className="lead-bar"><LeadButton level="director" scope={dept} label={`${name} director`} /><ReportOn on={dept} name={name} className="lead-b" label={`Report on ${name}…`} /></div>
      <Tracker source={source} chrome={false} onOpen={(t) => router.push(`/t/${dept}/${t.key}`)} />
    </>
  );
}
