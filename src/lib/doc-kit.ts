// Running docs (#108): every running doc reads as the same five chapters (docs-types.ts
// CHAPTERS), each with its own block; `outline` is the doc in that order, for the reader, its
// contents and the PDF. Pure and client-safe.
import { CHAPTERS, type ChapterId, type DocMeta, type Section } from "./docs-types.ts";

export const SUMMARY_ID = "where-things-stand";

export const isChapter = (v: unknown): v is ChapterId => CHAPTERS.some((c) => c.id === v);
/** The chapter a section reads in. One filed before chapters goes by what it is: notes are notes, a report or digest is a change. */
export const chapterOf = (s: Pick<Section, "id" | "chapter" | "title" | "by">): ChapterId =>
  s.id === SUMMARY_ID ? "stand" : s.chapter ?? (s.by !== "import" && /^(notes?|meeting|triage)\b/i.test(s.title) ? "notes" : "changes");

type Doc = Pick<DocMeta, "summary" | "sections" | "created" | "project">;
/** Chapter 1's page for a doc that hasn't saved one yet: shown from what the doc holds, stored on its next change. */
const unsaved = (m: Doc): Section => ({ id: SUMMARY_ID, title: "Where things stand", kind: "living", chapter: "stand", added: m.created, by: "mission-control", versions: [] });

export type Chapter = { id: ChapterId; n: number; title: string; sections: Section[]; /** In a department's doc with several projects: its entries under each project's sub-heading ("" for none). */ groups: { project: string; sections: Section[] }[] };
/**
 * A doc as it reads: the five chapters, always all of them and always in order. Chapter 1 opens
 * on the summary; inside a chapter the doc's own order holds (newest first unless he turned it).
 */
export function outline(m: Doc, deleted = false): Chapter[] {
  const live = m.sections.filter((s) => deleted || !s.deleted);
  return CHAPTERS.map((c, k) => {
    const own = live.filter((s) => chapterOf(s) === c.id);
    const named = m.project || c.id === "stand" ? [] : [...new Set(own.flatMap((s) => (s.project ? [s.project] : [])))];
    const groups = named.length ? [{ project: "", sections: own.filter((s) => !s.project) }, ...named.map((p) => ({ project: p, sections: own.filter((s) => s.project === p) }))].filter((g) => g.sections.length) : [];
    const sections = c.id === "stand" ? [m.summary ?? unsaved(m), ...own] : groups.length ? groups.flatMap((g) => g.sections) : own;
    return { id: c.id, n: k + 1, title: c.title, sections, groups };
  });
}
/** A doc's pages in reading order: chapter by chapter, the summary first. */
export const pagesOf = (m: Doc, deleted = false): Section[] => outline(m, deleted).flatMap((c) => c.sections);

/** A page's one line for the timeline: its lede, else its first paragraph. */
export function lineOfHtml(html: string): string {
  const body = html.replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, " ");
  const p = /<p class="lede"[^>]*>([\s\S]*?)<\/p>/i.exec(body) ?? /<header class="head">[\s\S]*?<\/h1><p>([\s\S]*?)<\/p>/i.exec(body) ?? /<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(body);
  const t = (p?.[1] ?? "").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
  return t.length > 180 ? `${t.slice(0, 177).replace(/\s+\S*$/, "")}…` : t;
}
