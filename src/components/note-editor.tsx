"use client";
// Editing a noted piece (or your own note) inside the preview, like a notes app:
// the rendered text is editable in place, with a toolbar for undo, redo,
// heading, bold, italic, highlight and lists. On close the page is read back
// into markdown (toMd) and saved. Highlights are ==text== in the notes.
import { memo, useEffect, useRef } from "react";
import { Markdown } from "./markdown";

// The rendered note is written once and then left to the browser: React must not
// re-render it while you edit, or it would undo your changes.
const Content = memo(function Content({ md }: { md: string }) { return <Markdown text={md} />; });

const cmd = (name: string, value?: string) => { document.execCommand(name, false, value); };
const BLOCK = /^(P|DIV|UL|OL|H[1-6]|BLOCKQUOTE|PRE|TABLE|IMG)$/;
const highlighted = (el: HTMLElement) => el.tagName === "MARK" || (!!el.style.backgroundColor && !/^(transparent|rgba\(0, 0, 0, 0\)|initial|inherit)$/.test(el.style.backgroundColor));

// The edited page back to the notes' markdown: the subset the notes render.
export function toMd(root: HTMLElement): string {
  const inl = (n: Node): string => {
    if (n.nodeType === Node.TEXT_NODE) return (n.textContent ?? "").replace(/\u00a0/g, " ").replace(/ {2,}/g, " ");
    if (!(n instanceof HTMLElement)) return "";
    if (n.dataset.md) return n.dataset.md;
    const kids = () => [...n.childNodes].map(inl).join("");
    const wrap = (k: string, m: string) => { const t = k.trim(); if (!t) return k; const lead = k.slice(0, k.indexOf(t[0])), tail = k.slice(k.lastIndexOf(t.at(-1)!) + 1); return `${lead}${m}${t}${m}${tail}`; };
    const t = n.tagName;
    if (t === "BR") return "\n";
    if (t === "CODE") return "`" + (n.textContent ?? "") + "`";
    if (t === "A") return `[${kids()}](${n.getAttribute("href") ?? ""})`;
    let out = kids();
    if (t === "B" || t === "STRONG" || n.style.fontWeight === "bold" || Number(n.style.fontWeight) >= 600) out = wrap(out, "**");
    if (t === "I" || t === "EM" || n.style.fontStyle === "italic") out = wrap(out, "*");
    if (highlighted(n)) out = wrap(out, "==");
    return out;
  };
  const blocks: string[] = [];
  const blk = (n: Node) => {
    if (n.nodeType === Node.TEXT_NODE) { const s = inl(n).trim(); if (s) blocks.push(s); return; }
    if (!(n instanceof HTMLElement)) return;
    if (n.dataset.md) { blocks.push(n.dataset.md); return; }
    const t = n.tagName;
    if (/^H[1-6]$/.test(t) || n.classList.contains("md-h")) { const s = inl(n).trim(); if (s) blocks.push("## " + s); return; }
    if (t === "UL" || t === "OL") { const items = [...n.children].map((li, i) => `${t === "OL" ? `${i + 1}.` : "-"} ${inl(li).replace(/\s*\n\s*/g, " ").trim()}`).filter((x) => !/^(-|\d+\.)\s*$/.test(x)); if (items.length) blocks.push(items.join("\n")); return; }
    if (t === "BLOCKQUOTE") { const s = inl(n).split("\n").map((x) => x.trim()).filter(Boolean).map((x) => "> " + x).join("\n"); if (s) blocks.push(s); return; }
    if (t === "PRE") { blocks.push("```\n" + (n.textContent ?? "").replace(/\n$/, "") + "\n```"); return; }
    const table = t === "TABLE" ? n : n.querySelector(":scope > table");
    if (table) {
      const rows = [...table.querySelectorAll("tr")].map((tr) => [...tr.children].map((c) => inl(c).replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ").trim()));
      if (rows.length) { const lines = rows.map((r) => `| ${r.join(" | ")} |`); lines.splice(1, 0, `| ${rows[0].map(() => "---").join(" | ")} |`); blocks.push(lines.join("\n")); }
      return;
    }
    if (t === "IMG") { blocks.push(`![screenshot](${n.getAttribute("src") ?? ""})`); return; }
    // A wrapper (the note's own root, or a div the browser made while you typed): its blocks, else a paragraph.
    if (t === "DIV" && [...n.children].some((c) => BLOCK.test(c.tagName) || (c as HTMLElement).dataset?.md)) { n.childNodes.forEach(blk); return; }
    const s = inl(n).replace(/\n{2,}/g, "\n").trim(); if (s) blocks.push(s);
  };
  root.childNodes.forEach(blk);
  return blocks.join("\n\n").trim();
}

const TOOLS: [string, string, () => void][] = [
  ["↶", "Undo (⌘Z)", () => cmd("undo")],
  ["↷", "Redo (⇧⌘Z)", () => cmd("redo")],
  ["H", "Heading", () => cmd("formatBlock", String(document.queryCommandValue("formatBlock")).toLowerCase() === "h2" ? "p" : "h2")],
  ["B", "Bold (⌘B)", () => cmd("bold")],
  ["I", "Italic (⌘I)", () => cmd("italic")],
  ["▌", "Highlight", () => { cmd("styleWithCSS", "true"); const on = (() => { const s = getSelection(); let x = s?.anchorNode as Node | null; while (x && !(x instanceof HTMLElement)) x = x.parentNode; for (let e = x as HTMLElement | null; e && !e.classList.contains("note-ed-page"); e = e.parentElement) if (highlighted(e)) return true; return false; })(); cmd("hiliteColor", on ? "transparent" : "rgb(250, 204, 21)"); cmd("styleWithCSS", "false"); }],
  ["•", "Bullets", () => cmd("insertUnorderedList")],
  ["1.", "Numbered", () => cmd("insertOrderedList")],
];

export const NoteEditor = memo(function NoteEditor({ md, onReady }: { md: string; onReady: (read: () => string) => void }) {
  const page = useRef<HTMLDivElement>(null);
  useEffect(() => { onReady(() => (page.current ? toMd(page.current) : md)); }, [onReady, md]);
  return <div className="note-ed">
    <div className="note-ed-bar" role="toolbar" aria-label="Edit this note">
      {TOOLS.map(([g, label, fn]) => <button key={label} type="button" className="mono" title={label} onMouseDown={(e) => e.preventDefault()} onClick={fn}>{g}</button>)}
      <span className="mono note-ed-hint">click to edit · OK saves</span>
    </div>
    <div ref={page} className="pad-pv-body note-ed-page" contentEditable suppressContentEditableWarning spellCheck><Content md={md} /></div>
  </div>;
});
