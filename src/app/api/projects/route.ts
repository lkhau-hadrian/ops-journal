import { NextResponse } from "next/server";
import { createProject, listProjects, saveProjects, updateProject } from "@/lib/store";
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  const b = await req.json();
  if (b.action === "agree") return NextResponse.json(updateProject(b.id, (p) => { if (b.rule && !p.agreements.includes(b.rule)) p.agreements.push(b.rule); }));
  if (b.action === "unagree") return NextResponse.json(updateProject(b.id, (p) => { p.agreements = p.agreements.filter((r) => r !== b.rule); }));
  if (b.action === "term") return NextResponse.json(updateProject(b.id, (p) => { p.glossary = p.glossary.filter((g) => g.term.toLowerCase() !== String(b.term).toLowerCase()); if (b.term && b.def) p.glossary.push({ term: b.term, def: b.def, added_by: "user" }); }));
  if (b.action === "unterm") return NextResponse.json(updateProject(b.id, (p) => { p.glossary = p.glossary.filter((g) => g.term.toLowerCase() !== String(b.term).toLowerCase()); }));
  if (b.action === "recolor") { const all = listProjects(); const p = all.find((x) => x.id === b.id); if (p) { p.color = b.color; saveProjects(all); } return NextResponse.json({ ok: true }); }
  return NextResponse.json(createProject(b.name, { repo: b.repo, color: b.color, jira: b.jira }));
}
