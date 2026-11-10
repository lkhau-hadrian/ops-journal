"use client";
// Which branches under the VP are showing: a department per row, on or off. Off takes the
// department off the map, and a question for the VP no longer reaches it (lib/branches.ts);
// its director keeps reporting, so turning it back on loses nothing. Saved in ~/.ops, so the
// heartbeat and every tab see the same choice.
import { useCallback, useEffect, useRef, useState } from "react";

type Dept = { id: string; name: string; color: string };

export function useHiddenBranches() {
  const [hidden, setHidden] = useState<string[]>([]);
  useEffect(() => {
    fetch("/api/branches", { cache: "no-store" }).then((r) => r.json()).then((b: { hidden: string[] }) => setHidden(b.hidden)).catch(() => {});
  }, []);
  const save = useCallback((next: string[]) => {
    setHidden(next); // the map changes at once; the file follows
    void fetch("/api/branches", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hidden: next }) }).catch(() => {});
  }, []);
  return [hidden, save] as const;
}

export function BranchFilter({ depts, hidden, onChange }: { depts: Dept[]; hidden: string[]; onChange: (hidden: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    // Capture: the map stops its own pointer events, so a click on it wouldn't bubble here.
    window.addEventListener("pointerdown", close, true); window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("pointerdown", close, true); window.removeEventListener("keydown", esc); };
  }, [open]);
  const off = hidden.filter((h) => depts.some((d) => d.id === h));
  const flip = (id: string) => onChange(hidden.includes(id) ? hidden.filter((h) => h !== id) : [...hidden, id]);
  const only = (id: string) => onChange(depts.map((d) => d.id).filter((d) => d !== id));
  return (
    <div className="bf" ref={box}>
      <button type="button" className={off.length ? "bf-b on" : "bf-b"} onClick={() => setOpen((o) => !o)} aria-expanded={open} title="Pick the department branches the map and the VP cover">
        Branches{off.length > 0 && <em>{off.length} hidden</em>}
      </button>
      {open && (
        <div className="bf-p" role="group" aria-label="Branches under the VP">
          <header><b>Branches under the VP</b>{off.length > 0 && <button type="button" onClick={() => onChange([])}>Show all</button>}</header>
          <ul>
            {depts.map((d) => (
              <li key={d.id} style={{ "--dept": d.color } as React.CSSProperties}>
                <label><input type="checkbox" checked={!hidden.includes(d.id)} onChange={() => flip(d.id)} /><i />{d.name}</label>
                <button type="button" className="bf-only" onClick={() => only(d.id)} title={`Show only ${d.name}`}>only</button>
              </li>
            ))}
          </ul>
          <p>A hidden branch is off the map and out of the VP&apos;s answers. It keeps reporting.</p>
        </div>
      )}
    </div>
  );
}
