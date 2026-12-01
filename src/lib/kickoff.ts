// The kick-off (gh#193, docs/ticket-workshop.md §2): what the task lead and its Planner are handed
// when Lannon says "let's work on <KEY>" to the project manager, or presses Kick off in the
// Workshop. Both are `ops kickoff`, and both read every part from disk (kickoff-read.ts): the
// ticket, its sub-tasks, and the PM's own records on it. Nothing is typed by hand or written by a
// model, so the two ways in hand over the same payload, with the same hash.
//
// Here: the payload's shape, its hash, and the section of the Planner's brief it becomes. Client-safe.
import type { ChapterId, Outlook } from "./docs-types.ts";
import { loopSection, type LoopPart } from "./kickoff-loop.ts";

export type KickoffBy = "pm" | "task-lead" | "workshop";
export type Kickoff = {
  key: string;
  at: string;
  by: KickoffBy;
  words: string; // Lannon's words: --because, or the Workshop's box
  also?: { at: string; by: KickoffBy; words: string }[]; // later kick-offs while the Planner drew: a note to it, never a second Planner
  ticket: { key: string; title: string; status: string; due: string | null; url: string; description: string };
  subtasks: { key: string; title: string; status: string; open: boolean; criteria: string[]; parent?: string }[]; // parent: a master plan's (gh#460), the ticket it's under
  pm: {
    epic: string | null; // the project it sits in; null = "No project"
    doc: { title: string; chapter: ChapterId; line: string; at: string; by: string; url: string }[];
    standing: { headline: string; outlook?: Outlook; at: string } | null;
    waiting: { what: string; on: string; from: "doc" | "needs-you" }[];
    decisions: string[]; // #171's decidedLines(KEY)
    prs: { repo: string; number: number; title: string; url: string; waits: string }[];
    report: string[]; // lines of the PM's latest report that name the ticket
  };
  loop?: LoopPart; // a ticket on the build loop (gh#331): what it holds, kicked off onto a plan with --from-loop
  hash: string;
};

/** Caps on each list (§2.2): the brief stays readable; the full payload is in its file. */
export const KICKOFF_CAPS = { doc: 8, waiting: 8, decisions: 20, prs: 8, report: 8 } as const;
/** The brief's kick-off section stays about this size: oldest decisions go first, then doc lines. */
export const KICKOFF_BYTES = 4096;

/** JSON with its keys sorted, so the same context always reads the same. */
function canonical(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(canonical).join(",")}]`;
  if (x && typeof x === "object") return `{${Object.keys(x).sort().filter((k) => (x as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical((x as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(x);
}

/** A stable 53-bit hash (cyrb53) as hex: pure, so the Workshop and the CLI compute the same one. */
function hash53(s: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}

/** A list as a set: the same items in another order read the same. */
const asSet = (xs: unknown[]) => xs.map(canonical).sort();

/** The context's hash: the ticket, its sub-tasks, the PM's parts and the loop's; not who sent it, when, or his words, nor the order its lists came in. */
export const kickoffHash = (k: Pick<Kickoff, "ticket" | "subtasks" | "pm" | "loop">) => hash53(canonical({
  ticket: k.ticket, subtasks: asSet(k.subtasks), loop: k.loop,
  pm: { epic: k.pm.epic, standing: k.pm.standing, doc: asSet(k.pm.doc), waiting: asSet(k.pm.waiting), decisions: asSet(k.pm.decisions), prs: asSet(k.pm.prs), report: asSet(k.pm.report) },
}));

/** A payload from its parts: each list cut to its cap, and the hash set. */
export function assemble(parts: Omit<Kickoff, "hash">): Kickoff {
  const pm = { ...parts.pm, doc: parts.pm.doc.slice(0, KICKOFF_CAPS.doc), waiting: parts.pm.waiting.slice(0, KICKOFF_CAPS.waiting), decisions: parts.pm.decisions.slice(-KICKOFF_CAPS.decisions), prs: parts.pm.prs.slice(0, KICKOFF_CAPS.prs), report: parts.pm.report.slice(0, KICKOFF_CAPS.report) };
  const k = { ...parts, pm };
  return { ...k, hash: kickoffHash(k) };
}

export const KICKOFF_WHO: Record<KickoffBy, string> = { pm: "the project manager", "task-lead": "the task lead", workshop: "Lannon, from the Workshop" };

/** "The kick-off" in the Planner's brief (§2.3): his words, then each of the PM's parts under its heading, an empty one said so. */
export function kickoffSection(k: Kickoff, file?: string): string[] {
  // Over KICKOFF_BYTES, the brief leaves out the oldest decisions, then the last doc lines, and says so; the payload's file keeps them all.
  let pm = k.pm, cut = 0;
  const fits = () => render({ ...k, pm }, file, cut).join("\n").length <= KICKOFF_BYTES;
  while (!fits() && pm.decisions.length) { pm = { ...pm, decisions: pm.decisions.slice(1) }; cut++; }
  while (!fits() && pm.doc.length > 1) { pm = { ...pm, doc: pm.doc.slice(0, -1) }; cut++; }
  return render({ ...k, pm }, file, cut);
}

function render(k: Kickoff, file: string | undefined, cut: number): string[] {
  const none = (what: string) => [`  (${what})`];
  const L = [
    "The kick-off:",
    "",
    `- Sent ${k.at.slice(0, 16).replace("T", " ")} by ${KICKOFF_WHO[k.by]}. Lannon's words: "${k.words.trim()}"`,
    ...(k.also ?? []).map((a) => `- Then ${a.at.slice(0, 16).replace("T", " ")}, by ${KICKOFF_WHO[a.by]}: "${a.words.trim()}"`),
    "",
    `The project manager's context for ${k.key}${k.pm.epic ? ` (project ${k.pm.epic})` : " (no project)"}, from its own records:`,
    "",
    "From its running doc:",
    ...(k.pm.doc.length ? k.pm.doc.map((d) => `- ${d.title} (${d.chapter}, ${d.at.slice(0, 10)}): ${d.line}`) : none("the project manager's doc has nothing on this ticket")),
    ...(k.pm.standing ? [`- Where things stand${k.pm.standing.outlook ? ` (${k.pm.standing.outlook})` : ""}: ${k.pm.standing.headline}`] : []),
    "",
    "Waiting:",
    ...(k.pm.waiting.length ? k.pm.waiting.map((w) => `- ${w.what} (on ${w.on})`) : none("nothing is waiting on this ticket")),
    "",
    "Already decided:",
    ...(k.pm.decisions.length ? k.pm.decisions.map((d) => `- ${d.replace(/^- /, "")}`) : none("no decisions yet on this ticket")),
    "",
    "Its pull requests:",
    ...(k.pm.prs.length ? k.pm.prs.map((p) => `- ${p.repo} #${p.number} ${p.title} (${p.waits}) ${p.url}`) : none("none open")),
    "",
    "The project manager's last report, where it names the ticket:",
    ...(k.pm.report.length ? k.pm.report.map((r) => `- ${r}`) : none("its last report doesn't name this ticket")),
    ...(k.loop ? ["", ...loopSection(k.key, k.loop)] : []),
  ];
  if (cut) L.push("", `(${cut} older line${cut === 1 ? "" : "s"} left out here to keep this short${file ? "" : ": the payload's file has them"})`);
  if (file) L.push("", `The whole payload, as it was sent: ${file}`);
  return L;
}
