import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { notFound } from "next/navigation";
import { hiddenBranches } from "@/lib/branches";
import { levelOfSlug, levelPage, seenAsCmd } from "@/lib/chain-view";
import { cachedRows, leavesOf, nudgedOf, seenOf, worldOf } from "@/lib/chain-world";
import { liveDepts } from "@v2/lib/depts-live";
import { progressByKey } from "@v2/lib/built-live";
import { ChainPage } from "@v2/components/chain-page";

// The reporting chain, one level a page (gh#427): /chain is the VP's, then /chain/director/legal,
// /chain/pm/ENTAPPS-292 and /chain/task-lead/ENTAPPS-746, each the same seven sections in order,
// every line one level down. ?view=seen-as is the page that level's agent reads (`ops chain …`).
export const dynamic = "force-dynamic";

const run = promisify(execFile);
const OPS = path.join(process.cwd(), "..", "src", "cli", "ops.ts");
const SCOPE = /^(?:[a-z0-9][a-z0-9-]{0,29}|[A-Z][A-Z0-9]+-\d+|gh#\d+)$/i;

export default async function ChainLevel({ params, searchParams }: { params: Promise<{ path?: string[] }>; searchParams: Promise<{ view?: string }> }) {
  const p = (await params).path ?? [];
  const { view } = await searchParams;
  const level = p.length === 0 ? "vp" : p.length === 2 ? levelOfSlug(p[0]) : null;
  const scope0 = p.length === 2 ? decodeURIComponent(p[1]) : "all";
  if (!level || (level !== "vp" && !SCOPE.test(scope0))) notFound();
  const scope = level === "vp" ? "all" : level === "director" ? scope0.toLowerCase() : /^gh#/i.test(scope0) ? scope0.toLowerCase() : scope0.toUpperCase();
  const hidden = hiddenBranches();
  const all = (await liveDepts().catch(() => [])).map((d) => ({ id: d.id, name: d.name }));
  // The VP absorbs only the branches Lannon is showing (lib/branches.ts); lower levels read their own.
  const w = worldOf(level === "vp" ? all.filter((d) => !hidden.includes(d.id)) : all, cachedRows);
  // What's built (gh#491): each open ticket's sub-tasks merged on GitHub or the floor, Jira's Done after it.
  const bars = await progressByKey(w.depts.flatMap((d) => w.rows(d.id)).filter((r) => !r.isEpic && r.statusCategory !== "done")).catch(() => new Map());
  w.progress = (k) => bars.get(k) ?? null;
  const at = new Date().toISOString();
  const page = levelPage(level, scope, w, { at, marker: seenOf(level, scope), nudged: nudgedOf(level, scope), leaves: level === "manager" ? leavesOf(scope) : [] });
  const seenAs = view === "seen-as" ? await seenAsText(seenAsCmd(level, scope)) : null;
  return <ChainPage page={page} seenAs={seenAs} />;
}

/** Exactly what that level's agent reads: `ops chain <level> <scope>`, run as it runs it. */
async function seenAsText(cmd: string): Promise<{ cmd: string; text: string; error?: string }> {
  try {
    const { stdout } = await run("node", ["--no-warnings", OPS, ...cmd.split(" ").slice(1)], { timeout: 90_000, maxBuffer: 8 << 20, env: { ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin` } });
    return { cmd, text: stdout };
  } catch (e) {
    return { cmd, text: "", error: (e as { stderr?: string }).stderr?.trim().slice(-400) || String(e) };
  }
}
