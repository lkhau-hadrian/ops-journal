// A seat's peek (gh#201), read from its transcript: what it's on in one plain line, its last steps
// in plain words, when this turn began, and its totals. Pure, so it's tested without a server;
// peek.ts reads the files and git, and placePeek puts the card beside its seat on the map.
import { hint } from "../../../src/lib/chat-status.ts";

export type Step = { ts: string; what: string };
export type PeekRead = { on: string | null; since: string | null; lastAt: string | null; steps: Step[]; turns: number; tokens: number };
export type Work = { files: number; add: number; del: number };
export type PeekData = PeekRead & { work: Work | null; branch: string | null };

// The imperative a tool's description starts with, in the past tense ("Run the tests" → "Ran the tests").
// Only these verbs: a description that starts any other way ("Replacement tests; run them") stays as it is.
const PAST: Record<string, string> = {
  run: "Ran", rerun: "Reran", read: "Read", find: "Found", show: "Showed", build: "Built", rebuild: "Rebuilt", get: "Got", make: "Made", take: "Took",
  write: "Wrote", rewrite: "Rewrote", set: "Set", put: "Put", stop: "Stopped", commit: "Committed", drop: "Dropped", see: "Saw", send: "Sent",
  tag: "Tagged", ship: "Shipped", plan: "Planned", split: "Split", grep: "Searched", diff: "Diffed", rerender: "Rerendered",
};
const REGULAR = new Set(("check list start install create add update fetch count verify copy kill wait restart remove delete push pull open close test " +
  "compare search print look replace move apply generate render query probe retry wire fix rename merge rebase clean launch attach inspect view " +
  "confirm patch edit extract measure load save call post deploy survey scan refresh reload sync stage record capture file mark note reply answer " +
  "ask tell review poll watch tail trigger schedule enable disable reset export import sort filter format lint seed mock stub try time trace " +
  "debug log dump parse resolve validate compile bundle serve kick nudge prune archive restore revert reopen resume").split(" "));
const past = (v: string): string | null => {
  if (PAST[v]) return PAST[v];
  if (!REGULAR.has(v)) return null;
  const w = /e$/.test(v) ? `${v}d` : /[^aeiou]y$/.test(v) ? `${v.slice(0, -1)}ied` : `${v}ed`;
  return w[0].toUpperCase() + w.slice(1);
};
/** "Run the full tests" → "Ran the full tests"; a description that isn't one of those imperatives stays as it is. */
export const pastOf = (d: string) => {
  const m = /^([A-Za-z]+)(\b.*)$/.exec(d.trim());
  const v = m && past(m[1].toLowerCase());
  return m && v ? v + m[2] : d.trim();
};

/** A file as a step names it: relative to the seat's folder when it's inside it, else its name. */
export const fileIn = (file: string, cwd: string | null) => (cwd && file.startsWith(cwd.replace(/\/$/, "") + "/") ? file.slice(cwd.replace(/\/$/, "").length + 1) : file.split("/").pop() ?? file);

/** A shell command with no description, by what it does: never the raw command, a heredoc or a script. */
export function commandWord(cmd: string): string {
  const c = cmd.trim().replace(/^(cd \S+ && )+/, "").replace(/^(\w+=\S+ )+/, "");
  const words = c.split(/\s+/).filter((w) => !/^-/.test(w)); // its words, without the flags
  const [a = "", b = "", d = ""] = words;
  if (/^(npm|pnpm|yarn)$/.test(a) && (b === "test" || (b === "run" && /^test/.test(d)))) return "Ran the tests";
  if (/^(npm|pnpm|yarn)$/.test(a) && b === "run" && /typecheck|tsc/.test(d)) return "Ran the typecheck";
  if (/^(npm|pnpm|yarn)$/.test(a) && b === "run" && d) return `Ran npm ${d.replace(/[^\w:-]/g, "")}`;
  if (/^(npm|pnpm|yarn)$/.test(a) && /^(i|install|ci)$/.test(b)) return "Installed packages";
  if (a === "npx" && b === "tsc") return "Ran the typecheck";
  if (a === "git") { const sub = words.slice(1).find((w) => /^[a-z][a-z-]+$/.test(w)); return sub ? `Ran git ${sub}` : "Ran git"; }
  if (a === "gh" && /^[a-z-]+$/.test(b)) return `Checked GitHub (gh ${b}${/^[a-z-]+$/.test(d) ? ` ${d}` : ""})`;
  if (/^(python3?|node|bash|sh|zsh|tsx|deno|bun)$/.test(a)) return "Ran a script";
  if (a === "curl") { const u = /https?:\/\/([^/\s'"]+)/.exec(c); return u ? `Called ${u[1]}` : "Made a web request"; }
  if (/^(cat|head|tail|sed|less|wc)$/.test(a)) return "Read a file";
  if (/^(grep|rg|ag)$/.test(a)) return "Searched the code";
  if (/^(ls|find|tree|du)$/.test(a)) return "Listed files";
  if (/^(mkdir|cp|mv|rm|touch|ln)$/.test(a)) return "Moved files around";
  if (/^(sleep|wait)$/.test(a)) return "Waited";
  return /^[\w.-]+$/.test(a) && a.length < 24 ? `Ran ${a}` : "Ran a command";
}

/** One tool call as a step, in the past tense: "Edited src/lib/ink-blocks.ts", "Ran the full tests". */
export function stepOf(name: string, input: Record<string, unknown> | undefined, cwd: string | null = null): string {
  const s = (k: string) => (typeof input?.[k] === "string" ? (input[k] as string).trim() : "");
  const file = s("file_path") ? fileIn(s("file_path"), cwd) : "";
  switch (name) {
    case "Edit": case "MultiEdit": return `Edited ${file || "a file"}`;
    case "Write": return `Wrote ${file || "a file"}`;
    case "Read": return `Read ${file || "a file"}`;
    case "NotebookEdit": return `Edited ${file || "a notebook"}`;
    case "Bash": return s("description") ? pastOf(s("description")) : commandWord(s("command"));
    case "Grep": return s("pattern") ? `Searched for “${s("pattern").slice(0, 50)}”` : "Searched the code";
    case "Glob": return s("pattern") ? `Looked for ${s("pattern").slice(0, 50)}` : "Looked for files";
    case "Agent": case "Task": return s("description") ? `Handed off: ${s("description")}` : "Handed a task to a helper";
    case "WebFetch": { const u = /https?:\/\/([^/\s]+)/.exec(s("url")); return u ? `Read ${u[1]}` : "Read a web page"; }
    case "WebSearch": return s("query") ? `Searched the web for “${s("query").slice(0, 50)}”` : "Searched the web";
    case "TodoWrite": return "Updated its to-do list";
    case "Skill": return s("skill") ? `Used the ${s("skill")} skill` : "Used a skill";
  }
  return hint(name, input); // anything else (an MCP tool) as the map words it
}

// A plan or progress line, the kind an agent writes between steps: "Next I'm…", "Now…", "Piece 2…".
const PLAN = /^(next[,:]? |now[,:]? |then[,:]? |i'?m (now )?\w+ing\b|i'll |(piece|step|part) \d+\b|first[,:]? |moving on\b|on to\b|starting\b)/i;
const plain = (t: string) => t.replace(/\*\*|__|`|^#+\s*|^[-*>]\s+|^\d+\.\s+/g, "").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\s+/g, " ").trim();
const clip = (t: string, n = 160) => { const c = t.replace(/:$/, ""); return c.length > n ? `${c.slice(0, n - 1).replace(/\s+\S*$/, "")}…` : c; };

/** What it's on, from a reply: its newest plan line if it wrote one, else its first sentence. */
export function onLine(text: string): string | null {
  const lines = text.split("\n").map(plain).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    for (const sentence of lines[i].split(/(?<=[.!?])\s+(?=[A-Z])/).reverse()) if (PLAN.test(sentence)) return clip(sentence);
  }
  const first = lines.find((l) => l.length > 12 && !/^[|:]/.test(l));
  return first ? clip(first.split(/(?<=[.!?])\s+(?=[A-Z])/)[0]) : null;
}

type Line = { type?: string; timestamp?: string; isSidechain?: boolean; isApiErrorMessage?: boolean; requestId?: string; message?: { usage?: Record<string, number>; content?: unknown } };

/** One pass over a transcript's lines, from `from`: the peek's lines and totals. */
export function readPeek(lines: string[], from: string | null = null, cwd: string | null = null, keep = 4): PeekRead {
  const r: PeekRead = { on: null, since: null, lastAt: null, steps: [], turns: 0, tokens: 0 };
  const seen = new Set<string>();
  let onAt = "";
  for (const raw of lines) {
    if (!raw) continue;
    let j: Line;
    try { j = JSON.parse(raw); } catch { continue; }
    if (!j.timestamp || (from && j.timestamp < from) || j.isSidechain) continue;
    const content = j.message?.content;
    if (j.type === "user") {
      const said = typeof content === "string" ? content : Array.isArray(content) ? (content as { type?: string; text?: string }[]).filter((p) => p.type === "text").map((p) => p.text ?? "").join(" ") : "";
      if (said.trim() && !said.trimStart().startsWith("<")) r.since = j.timestamp; // his message: this turn began
      continue;
    }
    if (j.type !== "assistant" || !Array.isArray(content) || j.isApiErrorMessage) continue;
    r.lastAt = j.timestamp;
    const key = j.requestId ?? j.timestamp;
    if (!seen.has(key)) {
      seen.add(key); r.turns++;
      const u = j.message?.usage ?? {};
      r.tokens += (u.output_tokens ?? 0) + (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
    }
    for (const p of content as { type?: string; text?: string; name?: string; input?: Record<string, unknown> }[]) {
      if (p.type === "tool_use" && p.name) r.steps.unshift({ ts: j.timestamp, what: stepOf(p.name, p.input, cwd) });
      else if (p.type === "text" && p.text?.trim()) { const l = onLine(p.text); if (l && j.timestamp >= onAt) { r.on = l; onAt = j.timestamp; } }
    }
    if (r.steps.length > keep * 4) r.steps.length = keep;
  }
  r.steps = r.steps.slice(0, keep);
  return r;
}

/** `git diff --shortstat`'s one line: " 4 files changed, 120 insertions(+), 30 deletions(-)". */
export function parseShortstat(out: string): Work | null {
  const n = (re: RegExp) => Number(re.exec(out)?.[1] ?? 0);
  const files = n(/(\d+) files? changed/);
  return out.trim() ? { files, add: n(/(\d+) insertions?\(\+\)/), del: n(/(\d+) deletions?\(-\)/) } : { files: 0, add: 0, del: 0 };
}

export type Rect = { x: number; y: number; w: number; h: number };
/** Where the peek goes: beside its card, never over it, inside the map's box (left/top/right/bottom).
 *  Right first, then left, below, above; when none fits whole, the side with the most room, kept in the box. */
export function placePeek(card: Rect, box: { left: number; top: number; right: number; bottom: number }, peek: { w: number; h: number }, gap = 10): { x: number; y: number; side: "right" | "left" | "below" | "above" | "none" } {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
  if (card.x + card.w < box.left || card.x > box.right || card.y + card.h < box.top || card.y > box.bottom) return { x: 0, y: 0, side: "none" };
  const ySide = clamp(card.y, box.top, box.bottom - peek.h), xStack = clamp(card.x, box.left, box.right - peek.w);
  const room = { right: box.right - (card.x + card.w + gap), left: card.x - gap - box.left, below: box.bottom - (card.y + card.h + gap), above: card.y - gap - box.top };
  if (room.right >= peek.w) return { x: card.x + card.w + gap, y: ySide, side: "right" };
  if (room.left >= peek.w) return { x: card.x - gap - peek.w, y: ySide, side: "left" };
  if (room.below >= peek.h) return { x: xStack, y: card.y + card.h + gap, side: "below" };
  if (room.above >= peek.h) return { x: xStack, y: card.y - gap - peek.h, side: "above" };
  const best = (Object.keys(room) as (keyof typeof room)[]).reduce((a, b) => (room[b] / (b === "right" || b === "left" ? peek.w : peek.h) > room[a] / (a === "right" || a === "left" ? peek.w : peek.h) ? b : a));
  if (best === "right") return { x: clamp(card.x + card.w + gap, box.left, box.right - peek.w), y: ySide, side: "right" };
  if (best === "left") return { x: clamp(card.x - gap - peek.w, box.left, box.right - peek.w), y: ySide, side: "left" };
  if (best === "below") return { x: xStack, y: clamp(card.y + card.h + gap, box.top, box.bottom - peek.h), side: "below" };
  return { x: xStack, y: clamp(card.y - gap - peek.h, box.top, box.bottom - peek.h), side: "above" };
}
