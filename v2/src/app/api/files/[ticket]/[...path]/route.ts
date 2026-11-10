import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { OPS_HOME } from "@/lib/store";
export const dynamic = "force-dynamic";

// GET /api/files/<ticket>/<file…> → one file a session made for this ticket, opened in the
// browser (notes, drafts, test results, screenshots). Read-only, and only from
// ~/.ops/artifacts/<ticket>: a path that escapes it is refused.
const TYPES: Record<string, string> = {
  ".md": "text/markdown; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".csv": "text/csv; charset=utf-8", ".json": "application/json",
  ".html": "text/html; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".pdf": "application/pdf",
};

export async function GET(_req: Request, { params }: { params: Promise<{ ticket: string; path: string[] }> }) {
  const { ticket, path: parts } = await params;
  if (!/^\d{1,4}$/.test(ticket)) return NextResponse.json({ error: "bad ticket" }, { status: 400 });
  const root = path.join(OPS_HOME, "artifacts", ticket);
  const file = path.resolve(root, ...parts.map(decodeURIComponent));
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return NextResponse.json({ error: "not found" }, { status: 404 });
  const type = TYPES[path.extname(file).toLowerCase()];
  if (!type) return NextResponse.json({ error: "not served" }, { status: 415 });
  // A note or draft (.md) opens as a readable page, styled like the reports, with a copy button.
  if (path.extname(file).toLowerCase() === ".md") {
    const md = fs.readFileSync(file, "utf8");
    return new NextResponse(notePage(path.basename(file), md), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
  }
  return new NextResponse(fs.readFileSync(file), { headers: { "Content-Type": type, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
}

const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const inline = (x: string) => esc(x).replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*([^*]+)\*/g, "<i>$1</i>");
/** Headings, paragraphs, bullet and numbered lists, bold, italics, code. Enough for a note. */
function notePage(name: string, md: string): string {
  const out: string[] = [];
  let list: "ul" | "ol" | null = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const raw of md.split("\n")) {
    const l = raw.trimEnd();
    const h = l.match(/^(#{1,3})\s+(.*)$/), ul = l.match(/^\s*[-*]\s+(.*)$/), ol = l.match(/^\s*\d+[.)]\s+(.*)$/);
    if (h) { close(); out.push(`<h${h[1].length + 1}>${inline(h[2])}</h${h[1].length + 1}>`); }
    else if (ul) { if (list !== "ul") { close(); out.push("<ul>"); list = "ul"; } out.push(`<li>${inline(ul[1])}</li>`); }
    else if (ol) { if (list !== "ol") { close(); out.push("<ol>"); list = "ol"; } out.push(`<li>${inline(ol[1])}</li>`); }
    else if (!l.trim()) close();
    else { close(); out.push(`<p>${inline(l)}</p>`); }
  }
  close();
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(name)}</title>
<style>:root{--paper:#f6f7f9;--sheet:#fff;--ink:#172033;--ink2:#536075;--rule:#dce1e9;--accent:#3456d1}
@media (prefers-color-scheme:dark){:root{--paper:#0f141d;--sheet:#161c27;--ink:#e6ebf3;--ink2:#aeb8c8;--rule:#2a3344;--accent:#7b93f2}}
body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif}
main{max-width:760px;margin:0 auto;padding:28px 24px 56px}.bar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:18px;color:var(--ink2);font-size:13px}
button{height:34px;padding:0 14px;border:0;border-radius:8px;background:var(--accent);color:#fff;font:600 13.5px inherit;cursor:pointer}
article{background:var(--sheet);border:1px solid var(--rule);border-radius:12px;padding:22px 26px}h2,h3,h4{margin:18px 0 8px}p{margin:0 0 12px}ul,ol{margin:0 0 12px;padding-left:22px}li{margin:4px 0}
code{font:.9em ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--rule);padding:1px 5px;border-radius:4px}</style></head>
<body><main><div class="bar"><span>${esc(name)}</span><button type="button" onclick="navigator.clipboard.writeText(document.querySelector('article').innerText).then(()=>{this.textContent='Copied';setTimeout(()=>this.textContent='Copy text',1500)})">Copy text</button></div>
<article>${out.join("\n")}</article></main></body></html>`;
}
