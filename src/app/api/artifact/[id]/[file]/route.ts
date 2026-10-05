import fs from "node:fs";
import path from "node:path";
import { artifactDir } from "@/lib/store";
export async function GET(_: Request, { params }: { params: Promise<{ id: string; file: string }> }) {
  const { id, file } = await params;
  const fp = path.join(artifactDir(id), path.basename(file));
  if (!fs.existsSync(fp)) return new Response("not found", { status: 404 });
  const ext = path.extname(fp).slice(1).toLowerCase();
  const type = ({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", pdf: "application/pdf", txt: "text/plain; charset=utf-8", md: "text/plain; charset=utf-8", csv: "text/csv; charset=utf-8", json: "application/json", mp4: "video/mp4", mov: "video/quicktime", mp3: "audio/mpeg" } as Record<string, string>)[ext] ?? "application/octet-stream";
  // Images, PDFs, text and media open in the browser; anything else downloads under its own name.
  const inline = /^(image|text|video|audio)\/|^application\/(pdf|json)/.test(type) && ext !== "svg";
  return new Response(fs.readFileSync(fp), { headers: { "content-type": type, "content-disposition": `${inline ? "inline" : "attachment"}; filename="${path.basename(fp).replace(/"/g, "")}"`, "x-content-type-options": "nosniff" } });
}
