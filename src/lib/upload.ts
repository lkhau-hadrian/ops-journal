// A file dropped or pasted into a notes document, saved into an artifacts folder
// under its own name. Answers the markdown for the note: an image inline, any
// other file as a chip. Server-only.
import fs from "node:fs";
import path from "node:path";
import { artifactDir } from "./store.ts";

const IMG: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
const MAX = 100 * 1024 * 1024;
const safe = (n: string) => n.normalize("NFKD").replace(/[^\w.\- ]+/g, "").replace(/\s+/g, "-").replace(/^[.-]+/, "").slice(-120) || "file";

export async function storeUpload(folder: string, req: Request): Promise<{ file: string; markdown: string; image: boolean; given: string } | { error: string; status: number }> {
  const type = (req.headers.get("content-type") ?? "").split(";")[0].trim();
  const buf = Buffer.from(await req.arrayBuffer());
  if (!buf.length) return { error: "empty file", status: 400 };
  if (buf.length > MAX) return { error: "over 100 MB", status: 413 };
  const given = new URL(req.url).searchParams.get("name") ?? "";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  let name = IMG[type] ? `note-${stamp}.${IMG[type]}` : safe(given);
  if (!IMG[type] && fs.existsSync(path.join(artifactDir(folder), name))) { const e = path.extname(name); name = `${path.basename(name, e)}-${stamp}${e}`; }
  fs.writeFileSync(path.join(artifactDir(folder), name), buf);
  const url = `/api/artifact/${folder}/${encodeURIComponent(name)}`;
  const size = buf.length < 1024 * 1024 ? `${Math.max(1, Math.round(buf.length / 1024))} KB` : `${(buf.length / 1024 / 1024).toFixed(1)} MB`;
  return { file: name, image: !!IMG[type], given, markdown: IMG[type] ? `![screenshot](${url})` : `[📎 ${given || name} · ${size}](${url})` };
}
