// Read aloud's text rules (Lannon, 3 Dec): what a section's words sound like, not how they're typed.
// Client-safe. A key reads as words (ENTAPPS-536 → "entapps 536"), a PR as its number, an arrow as
// "to"; links, emoji and the doc's separators go; a long paragraph is cut at sentence ends so each
// piece is spoken (and cached) on its own.

const MAX = 240; // characters a piece is cut at, on a sentence end: short pieces are made quickly, so the next is ready in time (4 Dec)

/** One block's text as it should be spoken, or "" when nothing in it is worth saying. */
export function speakable(text: string): string {
  if (!/[\p{L}\p{N}]/u.test(text.replace(/\p{Extended_Pictographic}/gu, ""))) return ""; // only symbols: nothing to say
  let t = text.normalize("NFKC");
  t = t.replace(/https?:\/\/\S+/g, "");
  t = t.replace(/\b([A-Z][A-Z0-9]{1,14})-(\d+)\b/g, (_, k: string, n: string) => `${k.toLowerCase()} ${n}`);
  t = t.replace(/(^|[\s(])#(\d+)\b/g, "$1number $2");
  t = t.replace(/\s*(→|⟶|->)\s*/g, " to ").replace(/\s*(←|<-)\s*/g, " from ");
  t = t.replace(/\s*[·•|]\s*/g, ", ").replace(/\s+[–—]\s+/g, ", ").replace(/\s*&\s*/g, " and ");
  t = t.replace(/\p{Extended_Pictographic}|️|‍/gu, "");
  t = t.replace(/[*_`]+/g, "").replace(/\s+/g, " ").replace(/\s+([,.;:!?])/g, "$1").replace(/^[,;:\s]+|[,;:\s]+$/g, "");
  return /[\p{L}\p{N}]/u.test(t) ? t : "";
}

/** A block's spoken text in pieces of at most MAX characters, cut after a sentence where it can be. */
export function pieces(text: string): string[] {
  const t = speakable(text);
  if (!t) return [];
  const out: string[] = [];
  let cur = "";
  for (const s of t.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) ?? [t]) {
    if (cur && (cur + s).length > MAX) { out.push(cur.trim()); cur = ""; }
    if (s.length > MAX) { for (let i = 0; i < s.length; i += MAX) out.push(s.slice(i, i + MAX).trim()); continue; }
    cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
