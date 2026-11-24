// Saved boards: the flow map's sketch put away whole, one file per board in
// ~/.ops/sketch-archive/<date-time>.json (plus a readable .md of the notes' text), and
// brought back as it was, every note where it stood. Server only.
import fs from "node:fs";
import path from "node:path";
import { writeFileAtomic } from "../../../src/lib/atomic.ts";
import { clean, type Shape } from "./sketch.ts";

export type SavedBoard = { name: string; at: string; count: number; notes: number; first: string; /** a meeting's board is named after it (#126) */ title?: string };

const NAME = /^\d{4}-\d{2}-\d{2}-\d{4}(-\d+)?$/;
const pad = (n: number) => String(n).padStart(2, "0");
/** A board's file name from its local time: 2026-11-18-2015, as the first one was saved. */
export const stampOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
export const isBoardName = (n: string) => NAME.test(n);

const LABEL: Record<Shape["kind"], string> = { sticky: "Note", rect: "Box", ellipse: "Ellipse", diamond: "Diamond", text: "Text", pen: "", arrow: "" };
/** The notes' text, readable: one heading per note, in the order they were drawn. */
export function boardMarkdown(shapes: Shape[], stamp: string, title?: string): string {
  const parts = [...shapes].sort((a, b) => a.z - b.z).flatMap((s) => ("text" in s && s.kind !== "arrow" && s.text.trim() ? [`## ${LABEL[s.kind]}\n\n${s.text.trim()}\n`] : []));
  return `# ${title ? `${title}: flow map notes` : "Flow map notes"}, saved ${stamp}\n\n${parts.join("\n")}`;
}
const titleOk = (t: unknown): t is string => typeof t === "string" && t.trim().length > 0 && t.length <= 120;

/** Writes the board to `dir` and returns its name; a second board in the same minute gets -2. A meeting's board keeps its title. */
export function archiveBoard(dir: string, raw: unknown, now = new Date(), title?: string): { name: string; count: number } {
  const shapes = clean(raw);
  const stamp = stampOf(now);
  let name = stamp;
  for (let i = 2; fs.existsSync(path.join(dir, `${name}.json`)); i++) name = `${stamp}-${i}`;
  const t = titleOk(title) ? title.trim() : undefined;
  writeFileAtomic(path.join(dir, `${name}.json`), JSON.stringify(t ? { title: t, shapes } : { shapes }) + "\n");
  writeFileAtomic(path.join(dir, `${name}.md`), boardMarkdown(shapes, name, t));
  return { name, count: shapes.length };
}

/** One saved board's notes, or null when the name isn't a board's. */
export function readBoard(dir: string, name: string): Shape[] | null {
  return readSaved(dir, name)?.shapes ?? null;
}
function readSaved(dir: string, name: string): { shapes: Shape[]; title?: string } | null {
  if (!isBoardName(name)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, `${name}.json`), "utf8")) as { shapes?: unknown; title?: unknown };
    return { shapes: clean(raw.shapes), ...(titleOk(raw.title) ? { title: raw.title } : {}) };
  } catch { return null; }
}

/** Every saved board, newest first, with how many notes it had and the first note's text. */
export function listBoards(dir: string): SavedBoard[] {
  let files: string[] = [];
  try { files = fs.readdirSync(dir); } catch { return []; }
  return files.filter((f) => f.endsWith(".json") && isBoardName(f.slice(0, -5))).map((f) => f.slice(0, -5)).sort().reverse().flatMap((name) => {
    const saved = readSaved(dir, name); if (!saved) return [];
    const { shapes, title } = saved;
    const [y, mo, d, hm] = name.split("-");
    const first = [...shapes].sort((a, b) => a.z - b.z).find((s) => "text" in s && s.kind !== "arrow" && s.text.trim());
    return [{ name, at: `${y}-${mo}-${d}T${hm.slice(0, 2)}:${hm.slice(2)}`, count: shapes.length, notes: shapes.filter((s) => s.kind === "sticky").length, first: first && "text" in first ? first.text.trim().split("\n")[0].slice(0, 80) : "", ...(title ? { title } : {}) }];
  });
}
