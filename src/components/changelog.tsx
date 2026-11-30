import type { ChangeEvent } from "@/lib/types";
import { fmtDate, fmtTime } from "@/lib/format";
const LABEL: Record<ChangeEvent["kind"], string> = { start: "start", stop: "stop", close: "close", reopen: "reopen", commit: "commit", "pr.open": "PR opened", "pr.merged": "PR merged", "pr.closed": "PR closed", "ci.pass": "CI green", "ci.fail": "CI red", entry: "entry", docs: "docs", seat: "seat", move: "moved" };
const TONE: Partial<Record<ChangeEvent["kind"], string>> = { "ci.fail": "text-red", "pr.closed": "text-red", "pr.merged": "text-green", "ci.pass": "text-green", start: "text-green", close: "text-amber", entry: "text-violet", commit: "text-ink", seat: "text-amber" };
export function Changelog({ events, limit }: { events: ChangeEvent[]; limit?: number }) {
  // Commits, PRs, CI, docs. Journal entries are excluded: the stream already
  // shows them as stamps and repeating them here doubled the list. Text first,
  // in full, because a clipped commit subject tells you nothing.
  const list = [...events].filter((c) => c.kind !== "entry").sort((a, b) => b.ts.localeCompare(a.ts)).slice(0, limit ?? events.length);
  if (list.length === 0) return <p className="text-mut">No repo events yet. Commits, PRs, and CI show up here as they happen.</p>;
  return (
    <ol className="m-0 list-none p-0">
      {list.map((c, i) => {
        const newDay = i === 0 || fmtDate(c.ts) !== fmtDate(list[i - 1].ts);
        return (
          <li key={c.id} className="border-t border-line-soft py-2 first:border-0">
            {newDay && <div className="lbl mb-1.5">{fmtDate(c.ts)}</div>}
            <div className="text-[16px] leading-[1.45] text-text">{c.url ? <a href={c.url} target="_blank" className="hover:underline">{c.text}</a> : c.text}</div>
            <div className="mono mt-0.5 flex gap-2 text-[14px] text-mut"><span className={`font-sans font-semibold uppercase tracking-[0.06em] ${TONE[c.kind] ?? "text-mut"}`}>{LABEL[c.kind]}</span><span>{fmtTime(c.ts)}</span>{c.kind === "commit" && c.ref && <span>{c.ref.slice(0, 7)}</span>}</div>
          </li>
        );
      })}
    </ol>
  );
}
