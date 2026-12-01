// What's running now in a department (gh#451): one row per epic, read live on every ask, never a doc
// write. Each row is its health word, its Now and Next lines (now-line.ts, the same words as the
// floor card, the project page and `ops chain pm`), what waits on Lannon (its PM's report and
// /approve's rows), and its PM report's age with #427's stale mark. Nothing in it is "now", so
// its ETag holds while nothing moved. Server only.
import { rollup, staleLine, type Report } from "@/lib/chain";
import { freshnessOf, childrenOf } from "@/lib/chain-view";
import { worldOf, cachedRows } from "@/lib/chain-world";
import { readApprovals } from "@/lib/approvals";
import { MC_REPO, openIssues } from "@/lib/gh-issues";
import type { EpicRow } from "@/lib/kickoff-epic";
import type { NowLine } from "@/lib/now-line";
import { leadsOf, readNow } from "@/lib/now-read";
import { service } from "@/lib/pm/service";
import { readPrs } from "@/lib/prs";
import { deptById } from "./depts";

export type EpicNow = {
  epic: string; title: string; href: string;
  health: Report["health"];
  report: { at: string; by: Report["by"] } | null; // its PM's own report; null: rolled up from its task leads'
  stale: string | null; // #427's mark: "stale: 2 reports below not absorbed"
  needs: { text: string; href: string }[]; // what waits on Lannon: its report's lines, then /approve's rows
  now: NowLine;
};
export type DeptNow = { dept: string; name: string; epics: EpicNow[] };

type BoardTask = EpicRow & { title: string; epic?: string; isEpic?: boolean };

/** A department's board as its tracker has it now (the Gantt's own, cached): tasks, then epics fetched by key. */
export async function boardOf(dept: string): Promise<BoardTask[] | null> {
  const d = deptById(dept);
  const b = d?.source ? await service(d.source)?.board().catch(() => null) : null;
  if (!b) return null;
  return [...b.tasks, ...(b.epics ?? []).filter((e) => !b.tasks.some((t) => t.key === e.key))]
    .map((t) => ({ key: t.key, title: t.title, statusCategory: t.statusCategory, blockedBy: t.blockedBy ?? [], epic: t.epic ?? "", isEpic: !!t.isEpic }));
}

/** An epic's tickets on the board, epics left out. */
export const ticketsOf = (board: BoardTask[], epic: string) => board.filter((t) => t.epic === epic && !t.isEpic);

/** One epic's Now line on its department's board. */
export const nowOfEpic = (dept: string, board: BoardTask[], epic: string, leads = leadsOf()) => readNow(epic, ticketsOf(board, epic), (k) => `/t/${dept}/${k}`, leads);

/** The department's rows: every epic on its board with a ticket under it, in the board's order; `only`, just that one. */
export async function deptNow(dept: string, only?: string): Promise<DeptNow | null> {
  const d = deptById(dept), board = await boardOf(dept);
  if (!d || !board) return null;
  const w = worldOf([{ id: d.id, name: d.name }], cachedRows), leads = leadsOf();
  const issues = openIssues().issues;
  const waiting = readApprovals({ prs: readPrs(MC_REPO).prs, issueTitle: (n) => issues.find((i) => i.number === n)?.title ?? null });
  const epics = board.filter((t) => t.isEpic && (!only || t.key === only) && ticketsOf(board, t.key).length);
  return {
    dept: d.id, name: d.name,
    epics: epics.map((e) => {
      const own = w.report("pm", e.key);
      const shown = own ?? rollup("pm", e.key, childrenOf("pm", e.key, w).map((c) => c.report).filter((r): r is Report => !!r));
      const keys = new Set([e.key, ...ticketsOf(board, e.key).map((t) => t.key)]);
      const asks = waiting.filter((r) => r.epic === e.key || keys.has(r.key));
      return {
        epic: e.key, title: e.title, href: `/t/${d.id}/${e.key}`,
        health: shown.health,
        report: own ? { at: own.at, by: own.by } : null,
        stale: staleLine(freshnessOf("pm", e.key, w)),
        needs: [...shown.needsLannon.map((text) => ({ text, href: "/approve" })), ...asks.map((r) => ({ text: `${r.what}: ${r.key}${r.title ? ` · ${r.title}` : ""}`, href: `/approve#${r.id}` }))],
        now: nowOfEpic(d.id, board, e.key, leads),
      };
    }),
  };
}
