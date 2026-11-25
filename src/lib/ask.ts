// A question for Lannon, as every seat asks it (Trailboss grill, TP-4/5/6, gh#171): the question,
// its options, the one recommended and why, and the default it goes with if he doesn't answer
// by a time. One record for the build loop's Builder, the crew's workers, the map and Needs you,
// so whatever asks him next (triage, #172) reuses it. A --must-ask question (money, production,
// a person's data, can't be undone) has no default and waits for him. Pure: client-safe.

export type Ask = {
  id: string; // q_<base36>: the decision log's line and the default's inbox key
  question: string;
  options: string[]; // two to six, answered by letter (a, b, c) or number
  recommend: number; // index into options
  because: string; // one line: why the recommendation
  default: number | null; // index into options; null on a must-ask
  by: string | null; // ISO: when the default applies; null on a must-ask
  mustAsk?: boolean;
  changes?: string; // what the answer decides, in a few words
  asked: string; // ISO
  from: string; // who asks: "the Builder", "Agent 3"
};

export type AskInput = { question: string; options?: string; recommend?: string; because?: string; default?: string; by?: string; mustAsk?: boolean; changes?: string; from: string };

export const MAX_OPTIONS = 6;
const TZ = "America/Los_Angeles";
const HOUR = 3600_000;
/** How long a question waits for Lannon before its default applies, unless --by says otherwise. */
export const DEFAULT_WAIT_MS = 4 * HOUR;
/** Lannon's working day, Pacific: a default never lands outside it (09:00 to 18:00, Monday to Friday). */
const DAY_START = 9, DAY_END = 18;

export const letter = (i: number) => String.fromCharCode(97 + i);
/** "(b) Equal height" */
export const optionLabel = (a: Pick<Ask, "options">, i: number) => `(${letter(i)}) ${a.options[i]}`;

/** Which option one word picks: a letter, a number, or the option's own words; null when it picks none. */
export function choiceOf(word: string, options: string[]): number | null {
  const w = word.trim().replace(/[.!]+$/, "");
  const m = w.match(/^\(?([a-z]|\d{1,2})\)?$/i);
  if (m) {
    const i = /\d/.test(m[1]) ? Number(m[1]) - 1 : m[1].toLowerCase().charCodeAt(0) - 97;
    return i >= 0 && i < options.length ? i : null;
  }
  const i = options.findIndex((o) => o.toLowerCase() === w.toLowerCase());
  return i >= 0 ? i : null;
}

/** Wall-clock parts of an instant in Pacific time. */
function pt(ms: number) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, min: +p.minute };
}
/** The instant a Pacific wall-clock time names. */
function ptWall(y: number, m: number, d: number, h: number, min = 0): number {
  const want = Date.UTC(y, m - 1, d, h, min);
  let at = want;
  for (let i = 0; i < 3; i++) { const q = pt(at); at -= Date.UTC(q.y, q.m - 1, q.d, q.h, q.min) - want; }
  return at;
}
const weekday = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 Sunday … 6 Saturday
const working = (y: number, m: number, d: number) => { const w = weekday(y, m, d); return w > 0 && w < 6; };

/** When a question asked at `asked` goes with its default: `wait` later, moved to 9am Pacific on the next working day when that falls outside his day. */
export function defaultBy(asked: number, wait = DEFAULT_WAIT_MS): number {
  const at = asked + wait, p = pt(at);
  const inDay = working(p.y, p.m, p.d) && p.h >= DAY_START && (p.h < DAY_END || (p.h === DAY_END && p.min === 0));
  if (inDay) return at;
  // Before 9 on a working day: 9 that day. Otherwise the next working day's 9.
  let day = Date.UTC(p.y, p.m - 1, p.d) + (p.h < DAY_START ? 0 : 24 * HOUR);
  for (let i = 0; i < 7; i++, day += 24 * HOUR) {
    const q = new Date(day);
    if (working(q.getUTCFullYear(), q.getUTCMonth() + 1, q.getUTCDate())) return ptWall(q.getUTCFullYear(), q.getUTCMonth() + 1, q.getUTCDate(), DAY_START);
  }
  return at;
}

/** --by: a wait ("90m", "2h", kept to his day like the default), a Pacific time today or tomorrow ("3:40pm", "15:40"), or an ISO time. */
export function parseBy(by: string | undefined, asked: number): number | string {
  if (!by) return defaultBy(asked);
  const s = by.trim().toLowerCase();
  let m = s.match(/^(\d+(?:\.\d+)?)\s*(m|min|h|hr|hours?)$/);
  if (m) { const n = Number(m[1]) * (m[2].startsWith("m") ? 60_000 : HOUR); return n > 0 ? defaultBy(asked, n) : "--by must be later than now"; }
  m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/);
  if (m && (m[2] || m[3])) {
    let h = Number(m[1]); const min = Number(m[2] ?? 0);
    if (m[3] === "pm" && h < 12) h += 12;
    if (m[3] === "am" && h === 12) h = 0;
    if (h > 23 || min > 59) return `can't read --by "${by}"`;
    const p = pt(asked);
    let at = ptWall(p.y, p.m, p.d, h, min);
    if (at <= asked) { const t = new Date(Date.UTC(p.y, p.m - 1, p.d) + 24 * HOUR); at = ptWall(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate(), h, min); }
    return at;
  }
  const at = Date.parse(by);
  if (Number.isNaN(at)) return `can't read --by "${by}": say 2h, 90m, 3:40pm or an ISO time`;
  return at > asked ? at : "--by must be later than now";
}

/** "3:40pm" today, "Wed 9:00am" this week, "25 Nov 9:00am" further off: Pacific, as Lannon reads it. */
export function whenText(iso: string, now = Date.now()): string {
  const ms = Date.parse(iso), p = pt(ms), n = pt(now);
  const h12 = p.h % 12 || 12, time = `${h12}:${String(p.min).padStart(2, "0")}${p.h < 12 ? "am" : "pm"}`;
  if (p.y === n.y && p.m === n.m && p.d === n.d) return time;
  const days = (Date.UTC(p.y, p.m - 1, p.d) - Date.UTC(n.y, n.m - 1, n.d)) / (24 * HOUR);
  const wd = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][weekday(p.y, p.m, p.d)];
  if (days > 0 && days < 7) return `${wd} ${time}`;
  return `${p.d} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][p.m - 1]} ${time}`;
}

/** The question, checked: an Ask, or the one-line reason it's refused. */
export function parseAsk(x: AskInput, id: string, asked: string): Ask | string {
  const question = x.question.trim();
  if (!question) return "say the question";
  const options = (x.options ?? "").split("|").map((o) => o.trim()).filter(Boolean);
  const how = '--options "<a> | <b> | <c>" --recommend <letter> --because "<one line>" --default <letter>';
  if (!x.options) return `refused: every question comes with its options, a recommendation and a default: ${how}`;
  if (options.length < 2) return `refused: give two or more options, split by " | ": ${how}`;
  if (options.length > MAX_OPTIONS) return `refused: ${options.length} options is too many for one question; keep it to ${MAX_OPTIONS} or split it`;
  if (!x.recommend) return "refused: say which option you recommend: --recommend <letter>";
  const recommend = choiceOf(x.recommend, options);
  if (recommend === null) return `refused: --recommend "${x.recommend}" isn't one of the options (a to ${letter(options.length - 1)})`;
  if (!x.because?.trim()) return "refused: say why you recommend it, in one line: --because \"…\"";
  let def: number | null = null, by: string | null = null;
  if (!x.mustAsk) {
    if (!x.default) return "refused: say what you'll go with if Lannon doesn't answer: --default <letter> (or --must-ask when it spends money, touches production or a person's data, or can't be undone)";
    def = choiceOf(x.default, options);
    if (def === null) return `refused: --default "${x.default}" isn't one of the options (a to ${letter(options.length - 1)})`;
    const at = parseBy(x.by, Date.parse(asked));
    if (typeof at === "string") return `refused: ${at}`;
    by = new Date(at).toISOString();
  }
  return { id, question: question.slice(0, 400), options: options.map((o) => o.slice(0, 160)), recommend, because: x.because.trim().slice(0, 240), default: def, by, ...(x.mustAsk ? { mustAsk: true } : {}), ...(x.changes?.trim() ? { changes: x.changes.trim().slice(0, 160) } : {}), asked, from: x.from };
}

/** Whether the default applies now: an open question, not a must-ask, past its time. */
export const defaultDue = (a: Ask | undefined, at: string) => !!a && !a.mustAsk && a.default !== null && !!a.by && Date.parse(at) >= Date.parse(a.by);

/** What the seat hears when the default applies. */
export const defaultText = (a: Ask, now?: number) => `No answer from Lannon by ${whenText(a.by!, now)}: going with ${optionLabel(a, a.default!)}.`;

/** What's typed into the seat when Lannon picks an option. */
export const answerText = (a: Ask, i: number) => `Lannon's answer to "${a.question.slice(0, 120)}": ${optionLabel(a, i)}.`;

/** "Goes with (b) Equal height at 3:40pm", or why it never will. */
export const fallbackLine = (a: Ask, now?: number) => a.mustAsk || a.default === null || !a.by ? "Must ask: it waits for you, never goes by default" : `Goes with ${optionLabel(a, a.default)} at ${whenText(a.by, now)}`;

/** The question with its options, for a ping's body or a log: one line each. */
export const askBody = (a: Ask, now?: number) => [a.question, ...a.options.map((o, i) => `${optionLabel(a, i)}${i === a.recommend ? " · recommended" : ""}`), `Recommended because ${a.because}`, fallbackLine(a, now)].join("\n");
