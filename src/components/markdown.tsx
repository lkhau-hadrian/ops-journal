"use client";
// Tiny markdown renderer for transcript text in the detail panel. Client-safe,
// no dependency. Handles what Claude Code replies actually use: headings,
// paragraphs, bullet and numbered lists, fenced code, tables, bold, italic,
// inline code, links, and images or files on their own line from this app's
// artifact route (pasted screenshots, dropped documents). Anything else falls through as text. Console styling.
import { Fragment, type ReactNode } from "react";

// Two tiers of bold. A bold run that opens a paragraph is a title for what
// follows ("**What I did**", "**Reproduction in the browser** on a Program…")
// and reads violet, like the digest above it. Bold inside a sentence or a list
// item is a term the writer wants found, and reads green. Position decides.
type Tier = "title" | "term";
function inline(s: string, key = 0, tier: Tier = "term"): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*)|(\*[^*\n]+\*)|(\[[^\]]+\]\((https?:\/\/[^)\s]+)\))|(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])|(==[^=\n]+==)/g;
  let last = 0, m: RegExpExecArray | null, i = 0;
  while ((m = re.exec(s))) {
    if (m.index > last) out.push(s.slice(last, m.index));
    const k = `${key}-${i++}`;
    if (m[1]) out.push(<code key={k}>{m[1].slice(1, -1)}</code>);
    else if (m[2]) out.push(<b key={k} className={`${tier === "title" && m.index === 0 ? "md-key" : "md-term"} font-semibold text-ink`}>{m[2].slice(2, -2).split(/(`[^`]+`)/).map((x, j) => x.startsWith("`") && x.endsWith("`") && x.length > 1 ? <code key={j}>{x.slice(1, -1)}</code> : x)}</b>);
    else if (m[3]) out.push(<i key={k}>{m[3].slice(1, -1)}</i>);
    else if (m[4]) { const label = m[4].slice(1, m[4].indexOf("]")); out.push(<a key={k} href={m[5]} target="_blank" rel="noreferrer" className="underline decoration-line underline-offset-2 hover:text-ink">{label}</a>); }
    else if (m[7]) out.push(<mark key={k} className="md-hl">{inline(m[7].slice(2, -2), key * 7 + i)}</mark>);
    else if (m[6]) out.push(<a key={k} href={m[6]} target="_blank" rel="noreferrer" className="underline decoration-line underline-offset-2 hover:text-ink">{m[6]}</a>);
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}

export function Markdown({ text, className = "" }: { text: string; className?: string }) {
  const lines = text.replace(/\r/g, "").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0, k = 0;
  const isTableRow = (l: string) => /^\s*\|.*\|\s*$/.test(l);
  const isSep = (l: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l);
  while (i < lines.length) {
    const l = lines[i];
    if (!l.trim()) { i++; continue; }
    // quote: consecutive lines starting with ">" (a zero-width space may follow it in saved notes)
    if (/^\s*>/.test(l)) {
      const buf: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\u200b?\s?/, ""));
      blocks.push(<blockquote key={k++} className="md-quote">{buf.map((b, j) => <Fragment key={j}>{inline(b, k * 100 + j, j === 0 ? "title" : "term")}{j < buf.length - 1 && <br />}</Fragment>)}</blockquote>);
      continue;
    }
    // image on its own line: ![alt](/api/artifact/<ticket>/<file>)
    const img = l.trim().match(/^!\[([^\]]*)\]\((\/api\/artifact\/[^)\s]+)\)$/);
    // A local screenshot from this app's own route; next/image adds nothing here.
    // eslint-disable-next-line @next/next/no-img-element
    if (img) { blocks.push(<img key={k++} src={img[2]} alt={img[1]} className="md-img" data-md={l.trim()} contentEditable={false} />); i++; continue; }
    // a file on its own line: [📎 name · size](/api/artifact/<ticket>/<file>), shown as a chip that opens it
    const file = l.trim().match(/^\[📎 ([^\]]+)\]\((\/api\/artifact\/[^)\s]+)\)$/);
    if (file) { const [name, size] = file[1].split(" · "); const ext = (name.match(/\.([a-z0-9]{1,5})$/i)?.[1] ?? "file").toUpperCase(); blocks.push(<a key={k++} href={file[2]} target="_blank" rel="noreferrer" className="md-file" title={`Open ${name}`} data-md={l.trim()} contentEditable={false}><span className="mono md-file-ext">{ext}</span><span className="md-file-name">{name}</span>{size && <span className="mono md-file-size">{size}</span>}</a>); i++; continue; }
    // fenced code
    const fence = l.match(/^\s*```(\w*)/);
    if (fence) {
      const buf: string[] = []; i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      blocks.push(<pre key={k++} className="mono m-0 overflow-x-auto border border-line-soft bg-soft px-3 py-2 text-[15px] leading-relaxed"><code className="bg-transparent p-0">{buf.join("\n")}</code></pre>);
      continue;
    }
    // a divider, optionally labelled: "---" or "--- from the terminals ---"
    const hr = l.trim().match(/^-{3,}(?:\s+(.+?)\s+-{3,})?$/);
    if (hr) { blocks.push(<div key={k++} className="md-hr" role="separator" data-md={l.trim()}>{hr[1] && <span className="mono md-hr-l">{hr[1]}</span>}</div>); i++; continue; }
    // heading
    const h = l.match(/^\s*(#{1,6})\s+(.*)$/);
    if (h) { const lvl = h[1].length; blocks.push(<div key={k++} className={`md-h md-h${Math.min(lvl, 3)} pt-1 font-bold text-ink`}>{inline(h[2], k)}</div>); i++; continue; }
    // table
    if (isTableRow(l) && i + 1 < lines.length && isSep(lines[i + 1])) {
      const cells = (r: string) => r.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      const head = cells(l); i += 2;
      const rows: string[][] = [];
      while (i < lines.length && isTableRow(lines[i])) rows.push(cells(lines[i++]));
      blocks.push(<div key={k++} className="md-table"><table className="t"><thead><tr>{head.map((c, j) => <th key={j}>{inline(c, k)}</th>)}</tr></thead><tbody>{rows.map((r, ri) => <tr key={ri}>{r.map((c, j) => <td key={j}>{inline(c, k * 100 + ri)}</td>)}</tr>)}</tbody></table></div>);
      continue;
    }
    // lists
    const bullet = /^\s*[-*•]\s+/, num = /^\s*\d+[.)]\s+/;
    if (bullet.test(l) || num.test(l)) {
      const ordered = num.test(l); const re = ordered ? num : bullet; const items: string[] = [];
      while (i < lines.length && (re.test(lines[i]) || (/^\s{2,}\S/.test(lines[i]) && items.length))) {
        if (re.test(lines[i])) items.push(lines[i].replace(re, "")); else items[items.length - 1] += " " + lines[i].trim();
        i++;
      }
      const Tag = ordered ? "ol" : "ul";
      blocks.push(<Tag key={k++} className={`m-0 flex flex-col gap-1 ${ordered ? "list-decimal" : "list-disc"} pl-5`}>{items.map((it, j) => <li key={j}>{inline(it, k * 100 + j)}</li>)}</Tag>);
      continue;
    }
    // paragraph: consecutive non-blank, non-special lines
    const buf: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^\s*```/.test(lines[i]) && !/^\s*#{1,6}\s/.test(lines[i]) && !/^\s*>/.test(lines[i]) && !bullet.test(lines[i]) && !num.test(lines[i]) && !(isTableRow(lines[i]) && isSep(lines[i + 1] ?? ""))) buf.push(lines[i++]);
    // A paragraph that opens on a bold sentence is the writer's point: one size up.
    const pull = /^\*\*[^*]{36,}\*\*/.test(buf[0] ?? "");
    blocks.push(<p key={k++} className={`m-0 ${pull ? "md-pull" : ""}`}>{buf.map((b, j) => <Fragment key={j}>{inline(b, k * 100 + j, j === 0 ? "title" : "term")}{j < buf.length - 1 && <br />}</Fragment>)}</p>);
  }
  return <div className={`flex flex-col gap-2.5 text-[16.5px] leading-relaxed text-text ${className}`}>{blocks}</div>;
}
