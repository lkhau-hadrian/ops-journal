"use client";
// Last week's write-up one click away (gh#229): the first row of a section's History when one of its
// versions was tagged at a Thursday triage. Show opens the newest tagged version.
import type { SectionVersion } from "@/lib/docs-types";

export function LastThursday({ versions, viewing, onShow }: { versions: SectionVersion[]; viewing: number; onShow: (n: number) => void }) {
  const v = [...versions].reverse().find((x) => x.tags?.length);
  if (!v) return null;
  return (
    <li className={`dx-thu${viewing === v.n ? " on" : ""}`}>
      <span>Last Thursday · {v.tags!.at(-1)} · v{v.n}</span>
      <button type="button" onClick={() => onShow(v.n)}>{viewing === v.n ? "Showing" : "Show"}</button>
    </li>
  );
}
