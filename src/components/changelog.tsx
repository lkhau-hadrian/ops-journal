import type { ChangeEvent } from "@/lib/types";
import { fmtDate, fmtTime } from "@/lib/format";
const LABEL: Record<ChangeEvent["kind"], string> = { start: "start", stop: "stop", close: "close", reopen: "reopen", commit: "commit", "pr.open": "PR opened", "pr.merged": "PR merged", "pr.closed": "PR closed", "ci.pass": "CI green", "ci.fail": "CI red", entry: "entry", docs: "docs" };
const TONE: Partial<Record<ChangeEvent["kind"], string>> = { "ci.fail": "text-red", "pr.closed": "text-red", "pr.merged": "text-green", "ci.pass": "text-green", start: "text-green", close: "text-amber", entry: "text-violet", commit: "text-ink" };
export function Changelog({ events, limit }: { events: ChangeEvent[]; limit?: number }) {
  const list = [...events].sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, limit ?? events.length);
  if (list.length === 0) return <p className="text-mut">No repo events yet. Commits, PRs, and CI show up here as they happen.</p>;
  return (
    <ol className="mono m-0 list-none p-0 text-[12px]">
      {list.map((c, i) => (
        <li key={c.id} className="grid grid-cols-[52px_64px_84px_1fr] items-baseline gap-3 border-t border-line-soft py-1.5 first:border-0">
          <span className="text-mut">{i === 0 || fmtDate(c.ts) !== fmtDate(list[i - 1].ts) ? fmtDate(c.ts) : ""}</span>
          <span className="text-mut">{fmtTime(c.ts)}</span>
          <span className={`font-sans text-[10.5px] font-semibold uppercase tracking-[0.06em] ${TONE[c.kind] ?? "text-mut"}`}>{LABEL[c.kind]}</span>
          <span className="min-w-0 truncate text-text">{c.url ? <a href={c.url} target="_blank" className="hover:underline">{c.text}</a> : c.text}{c.kind === "commit" && c.ref && <span className="ml-2 text-mut">{c.ref}</span>}</span>
        </li>
      ))}
    </ol>
  );
}
