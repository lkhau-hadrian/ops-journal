import fs from "node:fs";
import path from "node:path";
import { artifactDir } from "@/lib/store";
export async function GET(_: Request, { params }: { params: Promise<{ id: string; file: string }> }) {
  const { id, file } = await params;
  const fp = path.join(artifactDir(id), path.basename(file));
  if (!fs.existsSync(fp)) return new Response("not found", { status: 404 });
  const ext = path.extname(fp).slice(1).toLowerCase();
  const type = ({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", pdf: "application/pdf" } as Record<string, string>)[ext] ?? "application/octet-stream";
  return new Response(fs.readFileSync(fp), { headers: { "content-type": type } });
}
