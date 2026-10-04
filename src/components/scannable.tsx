"use client";
// Make a one-line message scannable without changing its words. Anchors the
// eye lands on when skimming (ticket ids, issue and PR refs, Jira keys, file
// names, times, quoted strings) get a quiet mono chip. The writer's **marks**
// are the one bright layer, in violet. Nothing else is emphasised.
import { Fragment } from "react";

const ANCHOR = /(\b(?:[a-z-]+#|#)\d{2,6}\b|\b[A-Z][A-Z0-9]{1,9}-\d{1,6}\b|\b0\d{2}\b|\b\d{1,2}:\d{2}(?:\s?[AP]M)?\b|\b[\w./-]+\.(?:tsx?|jsx?|css|md|json|sql|py|sh|yml|yaml|html|png)\b|`[^`]+`|"[^"]{2,60}"|(?<![A-Za-z])'[^']{2,60}'(?![A-Za-z])|\b(?:PR|issue|ticket|commit)\s+#?\d+\b|\b[0-9a-f]{7,10}\b)/g;

// Writers mark the two or three phrases that carry a paragraph's meaning with
// **bold**. Those become the brightest thing in the block; anchors and names
// are the quieter second layer. The eye lands on the bold first, then the ids.
export function Scannable({ text, plain = false }: { text: string; plain?: boolean }) {
  // Your own words carry no marks: you wrote them, you do not need to be told where to look.
  if (plain) return <ScannablePlain text={text.replace(/\*\*/g, "")} />;
  if (text.includes("**")) {
    const segs = text.split(/\*\*([^*]+)\*\*/g);
    return <>{segs.map((seg, i) => i % 2 === 1 ? <mark key={i} className="sc-key">{seg.replace(/`/g, "")}</mark> : <ScannablePlain key={i} text={seg} />)}</>;
  }
  return <ScannablePlain text={text} />;
}

function ScannablePlain({ text }: { text: string }) {
  const parts: React.ReactNode[] = [];
  const rest = text; let k = 0;
  // Split on anchors first, then names inside the plain runs.
  const pieces = rest.split(ANCHOR);
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i]; if (!p) continue;
    if (i % 2 === 1) { parts.push(<span key={k++} className="sc-anchor">{p.startsWith("`") && p.endsWith("`") ? p.slice(1, -1) : p}</span>); continue; }
    parts.push(<Fragment key={k++}>{p}</Fragment>);
  }
  return <>{parts}</>;
}
