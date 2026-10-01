"use client";
// Which projects Today hides. One choice per viewer, remembered across reloads;
// storage may be unavailable, so every access is guarded and the default is
// "show everything". Ids, not names, so a rename does not lose the choice.
import { useEffect, useState } from "react";

const KEY = "ops.today.hidden";
export function useHiddenProjects(): [Set<string>, (id: string) => void, () => void] {
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  useEffect(() => { const id = setTimeout(() => { try { const raw = localStorage.getItem(KEY); if (raw) setHidden(new Set(JSON.parse(raw) as string[])); } catch {} }, 0); return () => clearTimeout(id); }, []);
  const save = (next: Set<string>) => { setHidden(next); try { localStorage.setItem(KEY, JSON.stringify([...next])); } catch {} };
  const toggle = (id: string) => { const next = new Set(hidden); if (next.has(id)) next.delete(id); else next.add(id); save(next); };
  const clear = () => save(new Set());
  return [hidden, toggle, clear];
}
