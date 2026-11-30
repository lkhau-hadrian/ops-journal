// The flow map's Recent tab (gh#382): the chats, terminals and Workshops Lannon opened in the slot,
// newest first, up to 15, kept per viewer in localStorage (a convenience, as view-keep is), and which
// ones he opened this visit (sessionStorage). Storage blocked: the list is empty and nothing breaks.
// Pure and client-safe: no node modules.
import type { Seat } from "./flow";

export const CAP = 15;
const LIST = "mc-v3-recent";
const SEEN = "mc-v3-recent-seen";
type Store = Pick<Storage, "getItem" | "setItem">;

export type RecentKind = "chat" | "terminal" | "workshop";
/** What reopens it: a session's chat (or its terminal), or a Workshop by its door. */
export type RecentOpen = {
  chat?: { title: string; kind: Seat["kind"]; task: string; chat: { ticketId: string; segmentId: string }; dept?: string | null };
  plan?: string; roadmap?: string; director?: boolean;
};
export type Recent = RecentOpen & { id: string; kind: RecentKind; seat: string | null; title: string; dept: string | null; at: number };

/** One row per session (its chat and terminal are the same row) and one per Workshop. */
export const recentId = (o: RecentOpen): string | null =>
  o.roadmap ? `w:roadmap:${o.roadmap}` : o.director ? "w:director" : o.plan ? `w:plan:${o.plan}` : o.chat ? `s:${o.chat.chat.ticketId}/${o.chat.chat.segmentId}` : null;

/** The list with `r` opened now: on top, any older row for the same thing gone, at most CAP. */
export const opened = (list: Recent[], r: Omit<Recent, "at">, at = Date.now()): Recent[] =>
  [{ ...r, at }, ...list.filter((x) => x.id !== r.id)].slice(0, CAP);

/** The list without the row `id` (its ×). */
export const dropped = (list: Recent[], id: string): Recent[] => list.filter((x) => x.id !== id);

const isRow = (x: unknown): x is Recent => {
  const r = x as Recent;
  return !!r && typeof r.id === "string" && (r.kind === "chat" || r.kind === "terminal" || r.kind === "workshop") && typeof r.title === "string" && typeof r.at === "number";
};
const local = (): Store | null => { try { return window.localStorage; } catch { return null; } };
const session = (): Store | null => { try { return window.sessionStorage; } catch { return null; } };
const read = (key: string, store: Store | null): unknown[] => { try { const v = JSON.parse(store?.getItem(key) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; } };
const write = (key: string, v: unknown, store: Store | null) => { try { store?.setItem(key, JSON.stringify(v)); } catch { /* storage blocked: it lasts this visit */ } };

export const readRecent = (store = local()): Recent[] => read(LIST, store).filter(isRow).sort((a, b) => b.at - a.at).slice(0, CAP);
export const writeRecent = (list: Recent[], store = local()) => write(LIST, list, store);
/** The rows opened this visit (this tab), for their thin bar. */
export const readSeen = (store = session()): string[] => read(SEEN, store).filter((x): x is string => typeof x === "string");
export const writeSeen = (ids: string[], store = session()) => write(SEEN, ids, store);
