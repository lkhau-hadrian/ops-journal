"use client";
// A write-up's suggested updates (gh#228): an agent's or the facts' new text for a part that is
// Lannon's, kept beside his words. One button in the section's band opens them, each with Accept
// (his version, and the part goes back to its writer) or Dismiss (gone, and not suggested again).
import { useState } from "react";
import { PARTS } from "@/lib/framework";
import type { Section } from "@/lib/docs-types";

const titleOf = (id: string) => PARTS.find((p) => p.id === id)?.title ?? id;
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function SuggestBand({ s, onAct }: { s: Section; onAct: (b: Record<string, unknown>) => Promise<void> }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState("");
  const list = s.suggested ?? [];
  if (!list.length) return null;
  const act = (action: "accept" | "dismiss", part: string) => { setBusy(part); onAct({ action, section: s.id, part }).finally(() => setBusy("")); };
  return (
    <>
      <button type="button" className="dx-sug" title={`${list.length} suggested update${list.length === 1 ? "" : "s"} to parts you wrote`} onClick={() => setOpen((v) => !v)} aria-expanded={open}>{list.length === 1 ? "Suggested update" : `Suggested · ${list.length}`}</button>
      {open && (
        <ol className="dx-hist dx-sug-list" aria-label="Suggested updates">
          {list.map((x) => (
            <li key={x.part}>
              <span><b>{titleOf(x.part)}</b> · {x.by} · {when(x.at)}<q>{x.text || "Remove this part"}</q></span>
              <button type="button" disabled={!!busy} onClick={() => act("accept", x.part)} title="Put it in as your version; later updates to this part flow again">Accept</button>
              <button type="button" disabled={!!busy} onClick={() => act("dismiss", x.part)} title="Keep your words; this text won't be suggested again">Dismiss</button>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
