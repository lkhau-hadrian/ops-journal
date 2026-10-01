import fs from "node:fs";
import path from "node:path";
import { libraryFile } from "@/lib/library";
export const dynamic = "force-dynamic";
// GET /api/library/file/<Department>/<topic>/<file>. HTML renders inline; PDF renders inline too so the browser's viewer opens it.
export async function GET(_: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path: parts } = await params;
  const fp = libraryFile(parts.join("/"));
  if (!fp) return new Response("not found", { status: 404 });
  const ext = path.extname(fp).slice(1).toLowerCase();
  const type = ({ html: "text/html; charset=utf-8", pdf: "application/pdf", md: "text/markdown; charset=utf-8", png: "image/png" } as Record<string, string>)[ext] ?? "application/octet-stream";
  return new Response(fs.readFileSync(fp), { headers: { "content-type": type } });
}
