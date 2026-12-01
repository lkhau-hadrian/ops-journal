// An item's pull request words (gh#425: shared by `ops agent merge` and the heartbeat's own open): the
// title and body from its delivery report, and its screenshots committed to the branch so the body shows them. Server only.
import fs from "node:fs";
import path from "node:path";
import type { Item, Loop } from "./build-loop.ts";
import { git, repoSlug } from "./loop-git.ts";
import type { ReportInput } from "./report.ts";

/** The PR's title and body from the item's delivery report, the same shape the old path wrote. */
export function loopPrText(l: Loop, item: Item): { title: string; body: string } {
  const input = item.report && fs.existsSync(path.join(item.report, "report.json")) ? (JSON.parse(fs.readFileSync(path.join(item.report, "report.json"), "utf8")) as { input: ReportInput }).input : null;
  const slug = repoSlug(l.worktree);
  const sha = (() => { try { return git(l.worktree, "rev-parse", "HEAD"); } catch { return ""; } })();
  const img = (f: string) => `![](https://github.com/${slug}/blob/${sha}/docs/pr-assets/${item.key.toLowerCase()}/${path.basename(f)}?raw=true)`;
  const pairs = (input?.before_after ?? []).map((p) => `| ${img(p.before.file)} | ${img(p.after.file)} |\n| ${p.before.caption} | ${p.after.caption} |`).join("\n");
  const body = [
    "## What", "", input?.summary ?? item.summary ?? "", "",
    ...(input?.why ? [input.why, ""] : []),
    ...(input?.changes?.length ? ["## Changes", "", ...input.changes.map((c) => `- ${c.where ? `\`${c.where}\`: ` : ""}${c.what}`), ""] : []),
    ...(pairs ? ["## Before and after", "", "| Before | After |", "|---|---|", pairs, ""] : []),
    ...((input?.shots ?? []).length ? ["## Screenshots", "", ...input!.shots!.map((x) => `${img(x.file)}\n${x.caption}\n`)] : []),
    ...(input?.checks?.length ? ["## Tests", "", ...input.checks.map((c) => `- ${c.passed ? "✓" : "✗"} ${c.name}: ${c.result}`), "", `Reviewed by the ticket's Reviewer seat (${item.rounds.length} round${item.rounds.length === 1 ? "" : "s"})${item.verdict ? `; task lead's verdict: ${item.verdict.ready ? "ready" : "not ready"}, ${item.verdict.why}` : ""}.`, ""] : []),
    ...(input?.notes?.length ? ["## Not in this PR / notes", "", ...input.notes.map((n) => `- ${n}`), ""] : []),
    "🤖 Generated with [Claude Code](https://claude.com/claude-code)",
  ].join("\n");
  return { title: `[${item.key}] ${(input?.title ?? item.summary ?? item.key).replace(/\s+/g, " ").slice(0, 90)}`, body };
}

/** The screenshots from the item's report go on the branch, so the PR body can show them. */
export function commitPrAssets(l: Loop, item: Item) {
  if (!item.report || !fs.existsSync(path.join(item.report, "report.json")) || !fs.existsSync(l.worktree)) return;
  const input = (JSON.parse(fs.readFileSync(path.join(item.report, "report.json"), "utf8")) as { input: ReportInput }).input;
  const shots = [...(input.before_after ?? []).flatMap((p) => [p.before, p.after]), ...(input.shots ?? [])];
  if (!shots.length) return;
  const assets = path.join(l.worktree, "docs", "pr-assets", item.key.toLowerCase());
  fs.mkdirSync(assets, { recursive: true });
  for (const x of shots) { const src = path.join(item.report, path.basename(x.file)); if (fs.existsSync(src)) fs.copyFileSync(src, path.join(assets, path.basename(x.file))); }
  try { git(l.worktree, "add", assets); git(l.worktree, "commit", "-q", "-m", `[${item.key}] docs: before/after screenshots for the PR\n\nCo-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`); } catch {}
}
