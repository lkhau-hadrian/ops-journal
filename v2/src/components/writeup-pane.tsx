"use client";
// A ticket's living write-up where its work is shown (gh#232, 192-9): the Workshop and the ticket
// page show the section itself, from the doc's own section route, so it is the doc's page by
// construction (the same frame, helper and CSP; one renderer, framework.ts). The ink on it is the
// doc's: a mark drawn here is on that section in the doc, and the doc's marks show here.
import Link from "next/link";
import { useEffect, useState } from "react";
import type { Ink } from "@/lib/doc-ink";
import { useInk } from "./ink-layer";
import { PreviewFrame } from "./preview-frame";

export type WriteupAt = { dept: string; doc: string; section: string; n: number; title: string };

export function WriteupPane({ at, ticketKey }: { at: WriteupAt | null; ticketKey: string }) {
  const base = at ? `/api/docs/${at.dept}/${at.doc}` : "";
  const [init, setInit] = useState<{ shapes: Ink[]; rev: number } | null>(null);
  useEffect(() => {
    if (!base) return;
    let alive = true;
    fetch(`${base}/ink`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j: { shapes?: Ink[]; rev?: number } | null) => { if (alive && j && Array.isArray(j.shapes)) setInit({ shapes: j.shapes, rev: j.rev ?? 0 }); }).catch(() => {});
    return () => { alive = false; };
  }, [base]);
  const ink = useInk(base || "/api/docs/none/none", init);
  if (!at) return <p className="quiet wk-small">No write-up for {ticketKey} yet. Its task lead writes it with <code>ops writeup {ticketKey}</code> as the work moves, and the completion report is its last version.</p>;
  return (
    <div className="wu-pane">
      <PreviewFrame src={`${base}/s/${at.section}?v=${at.n}`} sid={at.section} title={`${at.title}, the write-up`} ink={ink} />
      <p className="wu-open"><Link href={`/docs/${at.dept}/${at.doc}#s=${at.section}`}>Open it in the doc ↗</Link> <span className="quiet">version {at.n} · the same page, and the same ink, as there</span></p>
    </div>
  );
}
