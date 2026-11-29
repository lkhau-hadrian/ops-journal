import fs from "node:fs";
import path from "node:path";
import { MC_REPO } from "@/lib/gh-issues";
import { notLocal } from "@v2/lib/local-only";
export const dynamic = "force-dynamic";

// GET /blueprint → Mission Control's master blueprint (gh#261): docs/blueprint/blueprint.html as this
// checkout has it, the page `ops blueprint fold` writes. Read only, and to a page on this machine only.
export async function GET(req: Request) {
  const no = notLocal(req);
  if (no) return new Response(no, { status: 403 });
  try {
    const html = fs.readFileSync(path.join(MC_REPO, "docs", "blueprint", "blueprint.html"), "utf8");
    return new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  } catch {
    return new Response("No blueprint in this checkout: ops blueprint fold writes docs/blueprint/blueprint.html.", { status: 404 });
  }
}
