import fs from "node:fs";
import path from "node:path";
import { notFound } from "next/navigation";
import { findProject } from "@/lib/store";
import { ProjectView } from "@/components/project-view";
export const dynamic = "force-dynamic";
export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; const p = findProject(id); if (!p) notFound();
  let readme: string | null = null;
  if (p.repo) for (const f of ["PRD.md", "docs/PRD.md", "README.md"]) { const fp = path.join(p.repo, f); if (fs.existsSync(fp)) { readme = fs.readFileSync(fp, "utf8").slice(0, 8000); break; } }
  return <ProjectView projectId={p.id} readme={readme} />;
}
