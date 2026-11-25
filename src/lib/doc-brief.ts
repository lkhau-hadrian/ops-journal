// A running doc's brief (#150): the doc as a leader reads it first, one line each, in the order
// he asks: what needs him, what's new since he last looked, what's at risk and by when, then
// everything else, folded. Every line comes from the doc and its projects' docs as they are (what
// their owners said is waiting, the sections added, the board's dates); a model writes none of
// it, and nothing is stored. Pure and client-safe.
import { clearedAs } from "./doc-kit.ts";
import type { BoardLine, Brief, BriefItem, BriefTo, DocMeta, Standing, Waiting } from "./docs-types.ts";

/** A project's doc under a department's own doc. */
export type BriefDoc = Pick<DocMeta, "id" | "dept" | "title" | "project" | "sections" | "standing" | "board" | "cleared">;
const DAY = 86_400_000;
const SOON = 7; // days: a date this close is at risk
const FIRST = 7; // days shown as new when he has never looked
const KEEP_CLEARED = 14; // days a cleared line its owner no longer says stays under Cleared
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"], DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const day = (iso: string) => { const d = new Date(iso); return `${DOW[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`; };
/** "Mon 23 Nov 8:15pm". */
const stamp = (iso: string) => { const d = new Date(iso), h = d.getHours(); return `${day(iso)} ${h % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")}${h < 12 ? "am" : "pm"}`; };
const onLannon = (w: Waiting) => /\blannon\b/i.test(w.on);
const done = (t: BoardLine) => /^(done|closed|resolved)/i.test(t.status);
const ymd = (iso: string) => iso.slice(0, 10);
const daysTo = (due: string, today: string) => Math.round((Date.parse(`${ymd(due)}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / DAY);
const localToday = () => new Date().toLocaleDateString("en-CA");

/**
 * The brief of `m`, with `kids` its projects' docs (a department's own doc). `since` is when he
 * last looked; `covered` says an item is already said by others (docs.ts coveredBy), so a
 * director's item one of its projects also says shows once, from the project.
 */
export function briefOf(m: BriefDoc, kids: BriefDoc[] = [], since?: string, covered: (item: string, others: string[]) => boolean = () => false, today = localToday(), now = Date.now()): Brief {
  const docs = [{ d: m, own: true }, ...kids.map((d) => ({ d, own: false }))];
  const label = (d: BriefDoc) => d.project ?? d.title;
  const at = (d: BriefDoc, own: boolean, to: Omit<BriefTo, "doc"> = {}): BriefTo => (own ? to : { doc: `${d.dept}/${d.id}`, ...to });
  // Who said it and when; a project's owner is named by its project ("Project manager · ENTAPPS-313" says it already).
  const who = (d: BriefDoc, own: boolean, st: Standing) => `${own || st.by.includes(label(d)) ? "" : `${label(d)} · `}${st.by}, ${day(st.at)}`;

  // What its owners said is waiting: on him first, then on anyone else. What he marked done
  // (#163) leaves once the same thing said twice is one, so another's wording can't bring it back.
  const said = docs.flatMap(({ d, own }) => (d.standing?.waiting ?? []).map((w, k) => ({ w, d, own, k, st: d.standing! })));
  const once = (list: typeof said) => list.filter((x) => !x.own || !covered(x.w.what, list.filter((y) => !y.own).map((y) => y.w.what)));
  const waits = (mine: boolean) => once(said.filter((x) => onLannon(x.w) === mine)).filter((x) => !clearedAs(x.w, x.d.cleared)).map(({ w, d, own, k, st }): BriefItem => ({
    id: `w:${d.id}:${k}`, text: w.what, sub: mine ? who(d, own, st) : `waits on ${w.on} · ${who(d, own, st)}`, when: st.at, to: at(d, own, { chapter: "open" }),
    ...(mine ? { clear: { doc: `${d.dept}/${d.id}`, what: w.what } } : {}),
  }));
  // What he marked done, newest first: when, his note, and whether its owner's report since still
  // says it. One its owner has dropped leaves the fold after two weeks; it stays cleared all the same.
  const cleared = docs.flatMap(({ d, own }) => (d.cleared ?? []).flatMap((c): BriefItem[] => {
    const st = d.standing, listed = (st?.waiting ?? []).some((w) => !!clearedAs(w, [c])), still = listed && !!st && st.at > c.said;
    if (!listed && now - Date.parse(c.at) > KEEP_CLEARED * DAY) return [];
    return [{ id: `c:${d.id}:${c.what}`, text: c.what, sub: `Done · you, ${stamp(c.at)}${own ? "" : ` · ${label(d)}`}`, when: c.at, to: at(d, own, { chapter: "open" }), clear: { doc: `${d.dept}/${d.id}`, what: c.what, note: c.note, still: still ? st!.by : undefined } }];
  })).sort((a, b) => (b.when ?? "").localeCompare(a.when ?? ""));

  // New since he last looked: each section added or rewritten, and one line for every standing rewritten.
  const from = since ?? new Date(now - FIRST * DAY).toISOString();
  const fresh: BriefItem[] = docs.flatMap(({ d, own }) => d.sections.filter((s) => !s.deleted).flatMap((s): BriefItem[] => {
    const last = s.versions.at(-1)?.at ?? s.added, isNew = s.added > from;
    if (!isNew && !(s.versions.length > 1 && last > from)) return [];
    return [{ id: `s:${d.id}:${s.id}`, text: s.title, sub: [own ? "" : label(d), isNew ? "" : "updated", s.line && s.line.toLowerCase() !== s.title.toLowerCase() ? s.line : ""].filter(Boolean).join(" · ") || undefined, when: isNew ? s.added : last, tone: isNew ? "new" : "updated", to: at(d, own, { section: s.id }) }];
  }));
  const restated = docs.filter(({ d }) => d.standing && d.standing.at > from);
  if (restated.length) {
    const lastAt = restated.map(({ d }) => d.standing!.at).sort().at(-1)!;
    const one = restated.length === 1 ? restated[0] : null;
    fresh.push({ id: "stand", text: one ? `${one.own ? "Where things stand" : `${label(one.d)}: where things stand`}, rewritten` : `Where things stand, rewritten for ${restated.map(({ d, own }) => (own ? d.title : label(d))).join(", ")}`, sub: one ? who(one.d, one.own, one.d.standing!) : undefined, when: lastAt, tone: "updated", to: one ? at(one.d, one.own, { chapter: "stand" }) : { chapter: "stand" } });
  }
  fresh.sort((a, b) => (b.when ?? "").localeCompare(a.when ?? ""));

  // At risk: what its owners say is at risk or blocked, then every open date past or this close.
  const outlooks = docs.flatMap(({ d, own }): BriefItem[] => {
    const st = d.standing;
    if (!st || (st.outlook !== "at risk" && st.outlook !== "blocked")) return [];
    return [{ id: `o:${d.id}`, text: st.why ?? (st.outlook === "blocked" ? "Blocked" : "At risk"), sub: `${st.outlook === "blocked" ? "Blocked" : "At risk"}, said by ${who(d, own, st)}`, when: st.at, tone: st.outlook === "blocked" ? "blocked" : "risk", to: at(d, own, { chapter: "stand" }) }];
  });
  const kidOf = (key: string) => kids.find((k) => k.project?.toLowerCase() === key.toLowerCase());
  const seen = new Set<string>();
  const lines = docs.flatMap(({ d }) => [...(d.board?.projects ?? []), ...(d.board?.tickets ?? [])]).filter((t) => !seen.has(t.key) && seen.add(t.key) && !done(t));
  const toOf = (t: BoardLine): BriefTo => { const k = kidOf(t.key); return k ? { doc: `${k.dept}/${k.id}` } : { chapter: "stand" }; };
  const dated = lines.filter((t) => t.due && daysTo(t.due, today) <= SOON).sort((a, b) => a.due!.localeCompare(b.due!)).map((t): BriefItem => ({
    id: `d:${t.key}`, text: t.title || t.key, sub: `${t.key} · ${t.status}${t.open ? ` · ${t.open} open` : ""}`, due: ymd(t.due!), tone: daysTo(t.due!, today) < 0 ? "late" : "soon", to: toOf(t),
  }));

  // Everything on the board, for "All tickets": the projects (with their open tickets), then the tickets with none.
  const own = m.board, projects = m.project ? [] : own?.projects ?? [];
  const tickets = [...projects, ...(own?.tickets ?? [])].filter((t) => !done(t)).map((t): BriefItem => ({
    id: `t:${t.key}`, text: t.title || t.key, sub: `${t.key} · ${t.status}${t.open ? ` · ${t.open} open` : ""}`, due: t.due ? ymd(t.due) : undefined, tone: t.due && daysTo(t.due, today) < 0 ? "late" : undefined, to: toOf(t),
  }));

  const st = m.standing;
  return { since, needs: waits(true), fresh, risks: [...outlooks, ...dated], others: waits(false), cleared, tickets, ticketsAt: own?.at, done: own?.done, outlook: st ? { outlook: st.outlook, why: st.why, by: st.by, at: st.at } : undefined };
}
