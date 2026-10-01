// library — the reMarkable folder, read as data. Nothing here writes; the
// remarkable-publish skill owns publishing. Departments are the folders (plus any
// manifest key), topics are their subfolders, documents are YYYY-MM-DD-<slug>.html
// with an optional sibling .pdf. Titles come from the HTML <title>. A document is
// linked back to the ticket whose artifact folder holds an HTML with the same
// title, so a row in the Library can jump to the work that produced it.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { artifactDir, listTickets } from "./store.ts";

export const LIBRARY_ROOT = process.env.REMARKABLE_ROOT ?? path.join(os.homedir(), "Documents", "remarkable");

import type { LibraryDepartment, LibraryDoc } from "./library-types.ts";
export type { LibraryDepartment, LibraryDoc };

const titleOf = (fp: string): string => {
  try { const s = fs.readFileSync(fp, "utf8").slice(0, 20000); const m = /<title>([^<]*)<\/title>/i.exec(s) ?? /<h1[^>]*>([^<]*)<\/h1>/i.exec(s); return (m?.[1] ?? "").replace(/\s+/g, " ").trim() || path.basename(fp, ".html"); } catch { return path.basename(fp, ".html"); }
};
const safe = (p: string) => { try { return fs.readdirSync(p, { withFileTypes: true }); } catch { return []; } };

// Title → ticket id, from every ticket's HTML artifacts. Built once per read.
function ticketByTitle(): Map<string, string> {
  const m = new Map<string, string>();
  for (const t of listTickets()) for (const a of t.artifacts) {
    if (a.kind !== "file" || !a.path?.endsWith(".html")) continue;
    const fp = path.join(artifactDir(t.id), a.path); if (fs.existsSync(fp)) m.set(titleOf(fp).toLowerCase(), t.id);
  }
  return m;
}

export function readLibrary(root = LIBRARY_ROOT): LibraryDepartment[] {
  let manifestDepts: string[] = [];
  try { manifestDepts = Object.keys(JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8")).departments ?? {}); } catch {}
  const folders = safe(root).filter((d) => d.isDirectory() && !d.name.startsWith(".")).map((d) => d.name);
  const depts = [...new Set([...folders, ...manifestDepts])].sort();
  const byTitle = ticketByTitle();
  return depts.map((dept) => {
    const topics = safe(path.join(root, dept)).filter((d) => d.isDirectory()).map((d) => d.name).sort().map((topic) => {
      const dir = path.join(root, dept, topic);
      const docs = safe(dir).filter((f) => f.isFile() && f.name.endsWith(".html")).map((f) => {
        const base = f.name.slice(0, -5); const m = /^(\d{4}-\d{2}-\d{2})-(.+)$/.exec(base);
        const title = titleOf(path.join(dir, f.name)); const rel = `${dept}/${topic}/${base}`;
        return { department: dept, topic, date: m?.[1] ?? "", slug: m?.[2] ?? base, title, html: `${rel}.html`, pdf: fs.existsSync(path.join(dir, `${base}.pdf`)) ? `${rel}.pdf` : null, ticket_id: byTitle.get(title.toLowerCase()) ?? null } satisfies LibraryDoc;
      }).sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
      return { name: topic, docs };
    }).filter((t) => t.docs.length > 0);
    return { name: dept, topics, count: topics.reduce((a, t) => a + t.docs.length, 0) };
  });
}

// Resolve a published path to a real file, refusing anything that escapes the root.
export function libraryFile(rel: string, root = LIBRARY_ROOT): string | null {
  const fp = path.resolve(root, rel); const base = path.resolve(root) + path.sep;
  if (!fp.startsWith(base) || !fs.existsSync(fp) || !fs.statSync(fp).isFile()) return null;
  return fp;
}
