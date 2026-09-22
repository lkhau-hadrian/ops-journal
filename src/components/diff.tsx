"use client";
// Unified diff, Console style: mono, 1px rules, added/removed tinted by line.
// Client-safe; takes the patch text the /diff route returns.
export function DiffView({ patch, status }: { patch: string; status?: string }) {
  if (!patch) return <p className="m-0 text-[13.5px] text-mut">{status === "unchanged" ? "No net change since segment start." : status === "missing" ? "File not found in the repo." : "No diff."}</p>;
  return (
    <pre className="mono m-0 overflow-x-auto border border-line-soft bg-bg text-[13px] leading-[1.5]">
      {patch.split("\n").map((l, i) => {
        const k = l.startsWith("+++") || l.startsWith("---") ? "hdr" : l.startsWith("@@") ? "hunk" : l.startsWith("+") ? "add" : l.startsWith("-") ? "del" : l.startsWith("…") ? "more" : "ctx";
        const cls = k === "add" ? "bg-green/10 text-green" : k === "del" ? "bg-red/10 text-red" : k === "hunk" ? "bg-soft text-mut" : k === "hdr" ? "text-faint" : k === "more" ? "text-mut italic" : "text-text";
        return <div key={i} className={`whitespace-pre px-2 ${cls}`}>{l || " "}</div>;
      })}
    </pre>
  );
}
