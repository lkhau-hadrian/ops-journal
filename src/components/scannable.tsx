"use client";
// Make a one-line message scannable without changing its words. Anchors the
// eye lands on when skimming (ticket ids, issue and PR refs, Jira keys, file
// names, times, quoted strings, capitalised names) get a mono face and a
// slightly brighter colour; the opening verb gets medium weight. One accent,
// not a rainbow, so the thread stays calm.
import { Fragment } from "react";

const ANCHOR = /(\b(?:[a-z-]+#|#)\d{2,6}\b|\b[A-Z][A-Z0-9]{1,9}-\d{1,6}\b|\b0\d{2}\b|\b\d{1,2}:\d{2}(?:\s?[AP]M)?\b|\b[\w./-]+\.(?:tsx?|jsx?|css|md|json|sql|py|sh|yml|yaml|html|png)\b|`[^`]+`|"[^"]{2,60}"|'[^']{2,60}'|\b(?:PR|issue|ticket|commit)\s+#?\d+\b|\b[0-9a-f]{7,10}\b)/g;
const NAME = /\b(Lannon|Sonya|Sean|Franklin|Matthew|Akash|Kylie|Baker|Rhys|Basil|Joseph|Greg|Albert|Straker|Zach|Claude)\b/g;
const LEAD = /^((?:[A-Z][a-z]+(?:ed|ing)|Blocked|Done|Merged|Fixed|Found|Ran|Built|Pushed|Opened|Closed|Stopped|Started|Restarted|Recorded|Committed|Resolved|Confirmed|Yes|No|Right)\b[^.,:;]{0,28}?)(?=[\s,.:;])/;

// Writers mark the two or three phrases that carry a paragraph's meaning with
// **bold**. Those become the brightest thing in the block; anchors and names
// are the quieter second layer. The eye lands on the bold first, then the ids.
export function Scannable({ text, lead = false }: { text: string; lead?: boolean }) {
  if (text.includes("**")) {
    const segs = text.split(/\*\*([^*]+)\*\*/g);
    return <>{segs.map((seg, i) => i % 2 === 1 ? <mark key={i} className="sc-key">{seg}</mark> : <ScannablePlain key={i} text={seg} lead={lead && i === 0} />)}</>;
  }
  return <ScannablePlain text={text} lead={lead} />;
}

function ScannablePlain({ text, lead = false }: { text: string; lead?: boolean }) {
  const parts: React.ReactNode[] = [];
  let rest = text; let k = 0;
  if (lead) { const m = rest.match(LEAD); if (m && m[1].length <= 34) { parts.push(<b key={k++} className="sc-lead">{m[1]}</b>); rest = rest.slice(m[1].length); } }
  // Split on anchors first, then names inside the plain runs.
  const pieces = rest.split(ANCHOR);
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i]; if (!p) continue;
    if (i % 2 === 1) { parts.push(<span key={k++} className="sc-anchor">{p}</span>); continue; }
    const runs = p.split(NAME);
    for (let j = 0; j < runs.length; j++) { const r = runs[j]; if (!r) continue; parts.push(j % 2 === 1 ? <span key={k++} className="sc-name">{r}</span> : <Fragment key={k++}>{r}</Fragment>); }
  }
  return <>{parts}</>;
}
