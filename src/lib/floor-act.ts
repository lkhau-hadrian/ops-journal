// He works through his PM (gh#419, FLOOR-16): every Needs you action is one `ops floor …` command the
// project manager runs on Lannon's quoted words. Each is refused without them, logs them in the decision
// log, carries the action into the seat it is for, and reports done only once that seat is seen to
// have acted. The PM never types into a pane. Here: the steps every one of them shares, with the world
// passed in (the CLI's is commands/floor.ts; the tests' are fakes). It reads screens with the shared readers:
// choice.ts's for menus (FLOOR-9), permission.ts's for permission dialogs (FLOOR-14). Server only.
import { choiceOf } from "./ask.ts";
import type { Decision } from "./decisions.ts";
import { menuOn, type Menu } from "./choice.ts";
import { alwaysPattern, dialogOn, type Answer, type Permitted } from "./permission.ts";

export type FloorKind = "approve" | "answer" | "merge" | "done" | "append" | "rule" | "fold" | "permit" | "jump";
/** Who carries his words: a project manager, a director or the VP, and where its role was read from. */
export type Sender = { role: "pm" | "director" | "vp"; scope: string; from: "env" | "seat" };

export class Refused extends Error {}
export const refuse = (m: string): never => { throw new Refused(m); };

const PAIRS: Record<string, string> = { '"': '"', "“": "”", "'": "'", "‘": "’" };
/** His words as --because carried them, one pair of outer quotes trimmed; refused when there are none (or only the usage's placeholder). */
export function wordsOf(v: unknown): string {
  let w = typeof v === "string" ? v.trim() : "";
  if (w.length >= 2 && PAIRS[w[0]] === w.at(-1)) w = w.slice(1, -1).trim();
  if (!w || /^<[^>]*>$/.test(w)) refuse('only on Lannon\'s word: pass --because "<his words, quoted>". Nothing was done.');
  return w;
}

/** The sender as a sentence says it. */
export const senderWord = (s: Sender) => (s.role === "vp" ? "the VP" : s.role === "director" ? `the ${s.scope} director` : `the ${s.scope} project manager`);

/** One action, as the CLI builds it: where his words are logged, what it does, and how it is seen done. */
export type Step = {
  kind: FloorKind;
  key: string; // the decision log it goes in: the ticket's or epic's key, else the sender's scope
  what: string; // "Approve plan r2 of ENTAPPS-831"
  /** The project the target is in, for a project manager's check; null when no project holds it; undefined when it has none to check. */
  project?: string | null;
  /** Do it with his words, or refuse before anything changed: the seat it went to and what was sent there. */
  carry: (words: string) => { seat: string; did: string } | Promise<{ seat: string; did: string }>;
  /** What shows the seat acted, or null while it hasn't yet. */
  confirm: () => string | null;
};

export type FloorIo = {
  log: (d: Omit<Decision, "ts">) => Decision;
  id: () => string;
  wait: (ms: number) => void;
  tries?: number; // how many looks before "not confirmed" (default 10)
  every?: number; // ms between them (default 3000)
};

export type Carried = { ok: boolean; kind: FloorKind; key: string; what: string; words: string; by: string; seat: string; did: string; confirmed: string | null; logged: string; note: string };

/** May this sender carry his words to this step? A seat never; a PM only inside its own project. */
export function allowed(s: Sender | null, seat: boolean, step: Pick<Step, "project" | "what">): Sender {
  if (seat) refuse("a Builder, Reviewer, Planner or worker never carries Lannon's words: his project manager does");
  if (!s) refuse("ops floor is how a project manager, a director or the VP carries Lannon's words; this session is none of them. In your own terminal, use the button on Needs you");
  if (s!.role === "pm" && step.project !== undefined && step.project !== s!.scope)
    refuse(`${step.what} is ${step.project ? `in ${step.project}` : "in no project"}, not in ${s!.scope}: a project manager carries his words only inside its own project`);
  return s!;
}

/**
 * The shared steps: his words, the sender, the action carried, one line in the decision log, then the seat
 * watched until it is seen to have acted. A refusal changes nothing and logs nothing; once carried, the
 * line is kept whatever the look finds, and `ok` is false until the seat is seen to act.
 */
export async function carryOut(step: Step, because: unknown, sender: Sender | null, seat: boolean, io: FloorIo): Promise<Carried> {
  const words = wordsOf(because);
  const s = allowed(sender, seat, step);
  const by = senderWord(s);
  const r = await step.carry(words);
  const line = io.log({ key: step.key, id: io.id(), question: step.what, options: [], recommend: null, choice: null,
    answer: `${step.what}, on his word: "${words.slice(0, 300)}"`, by: "Lannon", from: `${by}, through ops floor ${step.kind}`, words, floor: step.kind, seat: r.seat });
  let confirmed: string | null = null;
  const tries = io.tries ?? 10;
  for (let i = 0; i < tries && confirmed === null; i++) {
    if (i) io.wait(io.every ?? 3000);
    confirmed = step.confirm();
  }
  const note = confirmed !== null ? `Done: ${confirmed}. His words are in ${step.key}'s decision log.`
    : `Carried to ${r.seat}, but it isn't seen to have acted yet (${tries} look${tries === 1 ? "" : "s"}). His words are in ${step.key}'s decision log; look again before telling him it's done.`;
  return { ok: confirmed !== null, kind: step.kind, key: step.key, what: step.what, words, by, seat: r.seat, did: r.did, confirmed, logged: line.id, note };
}

// ── each action, built on the world passed in ───────────────────────────────

/** A seat's window as the CLI finds it: by seat name (ENTAPPS-831.S1.builder, pm.ENTAPPS-292) or tmux session. */
export type SeatAt = { seat: string; surface: string; key: string | null };
/** An open question by its id, and how its answer reaches the seat that asked. */
export type OpenAsk = { key: string; seat: string; options: string[]; question: string; tell: (answer: string) => string };
/** A PR's facts, as much of review-labels' Facts as the merge looks at. */
export type PrNow = { state: "open" | "merged" | "closed"; head: string; ci: string | null; mergeable: boolean; merge: string | null; unresolved: number; decision: string | null; holding: number };

export type World = {
  epicOf: (key: string) => string | null; // the project a ticket's in, or a plan's
  plan: { read: (key: string) => { status: string; revision: number } | null; approve: (key: string, n: number, words: string) => Promise<string> };
  roadmap: { read: (epic: string) => { approved: number | null } | null; approve: (epic: string, n: number, words: string) => Promise<string> };
  northstar: { read: (epic: string) => { status: string; version: number } | null; approve: (epic: string, v: number, words: string) => string };
  ask: (id: string) => OpenAsk | null;
  seat: (ref: string) => SeatAt | null;
  screen: (surface: string) => string | null;
  press: (surface: string, keys: string) => boolean;
  /** Option n of the menu on a surface, through its Needs you row when it has one (choice.ts choose); false when the keys didn't go in. */
  pick: (surface: string, m: Menu, n: number) => boolean;
  /** The Needs you row the beat filed for a pane's permission dialog (permission.ts), and its answer. */
  permission: { row: (surface: string) => { id: string; text: string; command: string | null; tool: string; role: string | null } | null; permit: (id: string, answer: Answer) => Permitted };
  pr: { now: (slug: string, n: number) => PrNow | null; key: (slug: string, n: number) => string | null; his: (slug: string) => boolean; merge: (slug: string, n: number, sha: string) => boolean; tell: (key: string, text: string) => string | null };
  jira: { parent: (sub: string) => string | null; status: (sub: string) => { name: string; done: boolean } | null; done: (sub: string, words: string) => string };
  doc: { append: (dept: string, words: string) => { doc: string; section: string; version: number; title: string }; has: (doc: string, section: string, version: number) => boolean };
  rules: { read: () => { id: string; rule: string; scope: string }[]; add: (r: { rule: string; why: string; scope: string; from: string }) => { id: string }; remove: (id: string) => void };
  /** A held jump (gh#422, jump.ts): his pick recorded, and for side or pause the kick-off it was held from. */
  jump: { read: (id: string) => { key: string; epic: string; state: string; why: string[] } | null; pick: (id: string, choice: string, words: string) => void; start: (key: string, words: string) => string };
};


/** ops floor approve plan|roadmap|northstar <KEY> --revision <n>: that revision exactly, as his button would. */
export function approveStep(w: World, what: "plan" | "roadmap" | "northstar", key: string, n: number): Step {
  if (!Number.isInteger(n) || n < 1) refuse(`say which ${what === "northstar" ? "version" : "revision"} he approved: --revision <n>, the one he saw`);
  const label = what === "plan" ? `plan r${n} of ${key}` : what === "roadmap" ? `roadmap r${n} of ${key}` : `north star v${n} of ${key}`;
  const project = what === "plan" ? w.epicOf(key) : key;
  return {
    kind: "approve", key, what: `Approve ${label}`, project,
    carry: async (words) => {
      const did = what === "plan" ? await w.plan.approve(key, n, words) : what === "roadmap" ? await w.roadmap.approve(key, n, words) : w.northstar.approve(key, n, words);
      return { seat: what === "plan" ? `${key}'s plan (its Planner retires, its first steps' Builders start)` : `${key}'s ${what === "roadmap" ? "roadmap" : "north star"}`, did };
    },
    confirm: () => {
      if (what === "plan") { const p = w.plan.read(key); return p?.status === "approved" && p.revision === n ? `${key}'s plan reads approved at r${n}` : null; }
      if (what === "roadmap") return w.roadmap.read(key)?.approved === n ? `${key}'s roadmap reads approved at r${n}` : null;
      const s = w.northstar.read(key);
      return s?.status === "approved" && s.version === n ? `${key}'s north star reads approved at v${n}` : null;
    },
  };
}

/** ops floor answer <q_id> <choice>: a filed question, answered in the seat that asked it. */
export function answerStep(w: World, id: string, answer: string): Step {
  if (!answer.trim()) refuse(`what did he answer? ops floor answer ${id} <letter, or his words> --because "<his words>"`);
  if (id.startsWith("menu:")) return menuStep(w, id.slice(5), answer);
  const q = w.ask(id) ?? refuse(`no open question ${id}: it was answered, it went with its default, or the id is wrong (ops decisions <KEY>)`);
  const pick = choiceOf(answer, q.options);
  return {
    kind: "answer", key: q.key, what: `Answer ${id} ("${q.question.slice(0, 80)}") with ${pick !== null ? `(${String.fromCharCode(97 + pick)}) ${q.options[pick]}` : `"${answer.slice(0, 80)}"`}`, project: w.epicOf(q.key),
    carry: () => ({ seat: q.seat, did: q.tell(answer) }),
    confirm: () => (w.ask(id) === null ? `${q.seat} has the answer and ${id} is closed` : null),
  };
}

/** ops floor answer menu:<seat> <n> (FLOOR-9's terminal menus): his option picked on the seat's screen, then the menu seen gone. */
export function menuStep(w: World, ref: string, answer: string): Step {
  const at = w.seat(ref) ?? refuse(`no live window for ${ref}: name a seat (ENTAPPS-831.S1.builder) or its tmux session`);
  const screen = w.screen(at.surface), m = menuOn(screen);
  if (!m) refuse(`${at.seat} isn't at a menu now${dialogOn(screen) ? " (it's a permission dialog: ops floor permit)" : ""}; nothing was pressed`);
  if (m!.multi) refuse(`${at.seat}'s menu is a pick-several one: it's answered in its chat, not with one key`);
  const said = answer.trim().replace(/[.!]+$/, "");
  const o = /^\d{1,2}$/.test(said) ? m!.options.find((x) => x.n === Number(said)) : (() => { const i = choiceOf(said, m!.options.map((x) => x.label)); return i === null ? undefined : m!.options[i]; })();
  if (!o) refuse(`"${answer}" picks none of ${at.seat}'s options: ${m!.options.map((x) => `${x.n}. ${x.label}`).join(" · ")}`);
  const same = (x: Menu | null) => !!x && x.question === m!.question && x.options.map((y) => y.label).join("|") === m!.options.map((y) => y.label).join("|");
  return {
    kind: "answer", key: at.key ?? at.seat, what: `Answer ${at.seat}'s menu ("${(m!.question || m!.header || "a choice").slice(0, 80)}") with ${o!.n}. ${o!.label}`, project: at.key ? w.epicOf(at.key) : null,
    carry: () => {
      if (!same(menuOn(w.screen(at.surface)))) refuse(`${at.seat}'s window has moved on from that menu; nothing was pressed`);
      if (!w.pick(at.surface, m!, o!.n)) refuse(`the keypress didn't reach ${at.seat}'s window`);
      return { seat: at.seat, did: `option ${o!.n} (${o!.label}) picked` };
    },
    confirm: () => { const now = w.screen(at.surface); return now !== null && !same(menuOn(now)) ? `the menu is gone from ${at.seat}'s screen` : null; },
  };
}

/** His three answers to a permission dialog, as permission.ts takes them; never a default. */
export const PERMIT: readonly Answer[] = ["once", "always", "no"];
export type Permit = Answer;

/** How his words read: no, always, or once (yes); null when they say none of the three. */
export function saidPermit(words: string): Permit | null {
  if (/^\s*(no|nope)\b|\b(deny|refuse|reject)\b|\bdo(n.?t| not) allow\b/i.test(words)) return "no";
  if (/\balways\b|don.?t ask( me)? again|every time|from now on/i.test(words)) return "always";
  if (/^\s*(don.?t|do not|stop)\b/i.test(words)) return "no";
  if (/\b(yes|yep|allow|ok|okay|approve|go ahead|let it|once)\b/i.test(words)) return "once";
  return null;
}

/**
 * ops floor permit <seat> once|always|no (FLOOR-14's permission items): his explicit choice only, carried through
 * the row the beat filed and permission.ts's permit(), as his click on it would be. No default: the choice is
 * required, his quoted words must say the same, and a dialog that changed since he saw it (--dialog) is refused.
 */
export function permitStep(w: World, ref: string, choice: string | undefined, seen?: string): Step {
  const at = w.seat(ref) ?? refuse(`no live window for ${ref}: name a seat (ENTAPPS-293.task-lead) or its tmux session`);
  const d = dialogOn(w.screen(at.surface));
  if (!d) refuse(`${at.seat} isn't at a permission dialog now; nothing was pressed`);
  const row = w.permission.row(at.surface);
  if (!row || row.text !== d!.text) refuse(`${at.seat}'s dialog isn't on Needs you yet: the next beat files it (ops floor show ${at.seat} reads it now). Nothing was pressed`);
  const what = row!.command ? `\`${row!.command}\`` : row!.tool;
  if (!PERMIT.includes(choice as Answer)) refuse(`say his choice exactly: once, always or no; there is no default. ${at.seat} asks to run ${what} ("${d!.text}")`);
  const norm = (x: string) => x.replace(/\s+/g, " ").trim().toLowerCase();
  if (seen && !norm(d!.text).includes(norm(seen).slice(0, 120))) refuse(`${at.seat}'s dialog isn't the one he answered: it now asks "${d!.text}". Show him this one`);
  if (choice === "always" && (!row!.role || !alwaysPattern(row!.command))) refuse(`${what} can only be allowed once or refused, never always`);
  return {
    kind: "permit", key: at.key ?? at.seat, what: `Answer ${at.seat}'s permission dialog (${what}) with ${choice}`, project: at.key ? w.epicOf(at.key) : null,
    carry: (words) => {
      const said = saidPermit(words);
      if (said !== choice) refuse(said ? `his words read as "${said}", not "${choice}": carry the choice he made` : `his words don't say once, always or no: ask him which, and quote him`);
      const r = w.permission.permit(row!.id, choice as Answer);
      if (!r.ok) return refuse(`${r.error} (${at.seat})`);
      return { seat: at.seat, did: choice === "once" ? "allowed once" : choice === "no" ? "refused, and told why" : `allowed, and \`${r.allowed?.command ?? alwaysPattern(row!.command)}\` put on his allow-list (a proposal: no setting is written)` };
    },
    confirm: () => { const now = w.screen(at.surface); return now !== null && dialogOn(now)?.text !== d!.text ? `the dialog is gone from ${at.seat}'s screen` : null; },
  };
}

/** ops floor merge <owner/repo>#<n>: on a repo whose merges are the PM's, once GitHub says it's clean. */
export function mergeStep(w: World, slug: string, n: number): Step {
  if (!/^[\w.-]+\/[\w.-]+$/.test(slug) || !Number.isInteger(n) || n < 1) refuse("say the PR as <owner/repo>#<n>");
  if (w.pr.his(slug)) refuse(`${slug}'s merges are Lannon's own (his GitHub button), not a project manager's`);
  const p = w.pr.now(slug, n) ?? refuse(`gh can't read ${slug}#${n} now`);
  if (p!.state !== "open") refuse(`${slug}#${n} is ${p!.state}`);
  const why = [p!.ci !== "success" && `checks are ${p!.ci ?? "not reported"}`, !p!.mergeable && "GitHub says it can't merge", p!.merge !== "clean" && `its merge state is ${p!.merge ?? "unknown"}`,
    p!.unresolved > 0 && `${p!.unresolved} review thread${p!.unresolved === 1 ? " is" : "s are"} open`, (p!.decision === "changes" || p!.holding > 0) && "a review asks for changes"].filter(Boolean);
  if (why.length) refuse(`${slug}#${n} isn't ready to merge: ${why.join("; ")}`);
  const key = w.pr.key(slug, n);
  return {
    kind: "merge", key: key ?? slug, what: `Merge ${slug}#${n}`, project: key ? w.epicOf(key) : null,
    carry: (words) => {
      if (!w.pr.merge(slug, n, p!.head)) refuse(`GitHub refused to merge ${slug}#${n} at ${p!.head.slice(0, 7)} (something was pushed since, or a check changed)`);
      const told = key ? w.pr.tell(key, `Lannon's word, carried by his PM: ${slug}#${n} is merged ("${words.slice(0, 160)}"). Run the post-merge steps.`) : null;
      return { seat: told ?? slug, did: `squash-merged at ${p!.head.slice(0, 7)}` };
    },
    confirm: () => (w.pr.now(slug, n)?.state === "merged" ? `GitHub reads ${slug}#${n} merged` : null),
  };
}

/** ops floor done <SUB-TASK>: to Done in Jira, through the tracker the Gantt reads. */
export function doneStep(w: World, sub: string): Step {
  const parent = w.jira.parent(sub) ?? refuse(`${sub} isn't a Jira sub-task Jira can read now`);
  return {
    kind: "done", key: parent!, what: `Move ${sub} to Done`, project: w.epicOf(parent!),
    carry: (words) => ({ seat: `Jira (${sub}, and the Gantt)`, did: w.jira.done(sub, words) }),
    confirm: () => { const s = w.jira.status(sub); return s?.done ? `Jira reads ${sub} ${s.name}` : null; },
  };
}

/** ops floor append <dept> …: a page into a running doc. */
export function appendStep(w: World, dept: string, by: Sender): Step {
  let put: { doc: string; section: string; version: number; title: string } | null = null;
  return {
    kind: "append", key: by.scope, what: `Add a page to ${dept}'s running doc`,
    carry: (words) => { put = w.doc.append(dept, words); return { seat: `the running doc ${put.doc}`, did: `"${put.title}" (section ${put.section}, v${put.version})` }; },
    confirm: () => (put && w.doc.has(put.doc, put.section, put.version) ? `${put.doc} holds "${put.title}" v${put.version}` : null),
  };
}

/** ops floor rule ["<rule>"]: one playbook rule, in his words unless the PM names it shorter. */
export function ruleStep(w: World, rule: string | undefined, why: string | undefined, scope: string, by: Sender): Step {
  let id: string | null = null;
  return {
    kind: "rule", key: by.scope, what: `Add a playbook rule${scope !== "all" ? ` for ${scope}` : ""}`,
    carry: (words) => { const text = rule?.trim() || words; id = w.rules.add({ rule: text, why: why?.trim() || `Lannon: "${words.slice(0, 300)}"`, scope, from: by.scope }).id; return { seat: "the playbook (every brief from now on)", did: `rule ${id}: "${text.slice(0, 120)}"` }; },
    confirm: () => (id && w.rules.read().some((r) => r.id === id) ? `the playbook holds ${id}` : null),
  };
}

/** ops floor fold <id> <id>… --into "<rule>": several rules become one; the old ones go once the new one is in. */
export function foldStep(w: World, ids: string[], into: string | undefined, scope: string | undefined, by: Sender): Step {
  if (ids.length < 2) refuse("fold takes two or more rule ids: ops floor fold <id> <id> --into \"<the one rule>\"");
  if (!into?.trim()) refuse('say the one rule they become: --into "<rule>"');
  const all = w.rules.read(), old = ids.map((id) => all.find((r) => r.id === id) ?? refuse(`no rule ${id} (ops rule list)`));
  const scopes = [...new Set(old.map((r) => r.scope))];
  const to = scope ?? (scopes.length === 1 ? scopes[0] : refuse(`those rules are for ${scopes.join(" and ")}: say which with --scope`));
  let id: string | null = null;
  return {
    kind: "fold", key: by.scope, what: `Fold ${ids.join(", ")} into one playbook rule`,
    carry: (words) => {
      id = w.rules.add({ rule: into!.trim(), why: `Folded from ${ids.join(", ")}; Lannon: "${words.slice(0, 240)}"`, scope: to, from: by.scope }).id;
      for (const x of ids) w.rules.remove(x);
      return { seat: "the playbook (every brief from now on)", did: `${ids.join(" + ")} → ${id}` };
    },
    confirm: () => { const now = w.rules.read(); return id && now.some((r) => r.id === id) && !ids.some((x) => now.some((r) => r.id === x)) ? `the playbook holds ${id} and none of ${ids.join(", ")}` : null; },
  };
}

const JUMP_PICKS = ["side", "pause", "cancel"];
/** ops floor jump <id> side|pause|cancel (FLOOR-17's held jumps): his pick exactly, as his button on the Needs you row; no default. */
export function jumpStep(w: World, id: string, choice: string | undefined): Step {
  const j = w.jump.read(id) ?? refuse(`no jump ${id}: ops kickoff named it when it was held, and it's the id on his Needs you row`);
  if (j!.state !== "held") refuse(`the jump of ${j!.key} (${id}) is ${j!.state}: nothing to pick`);
  if (!JUMP_PICKS.includes(choice ?? "")) refuse(`say his pick exactly: side, pause or cancel; there is no default. ${j!.key} was held because ${j!.why.join("; ")}`);
  const label = choice === "side" ? "Run side by side" : choice === "pause" ? "Pause what it steps on until it merges" : "Cancel the jump";
  return {
    kind: "jump", key: j!.key, what: `${label}, for the jump of ${j!.key}`, project: j!.epic,
    carry: (words) => {
      w.jump.pick(id, choice!, words);
      return choice === "cancel" ? { seat: `${j!.epic}'s roadmap`, did: "cancelled: nothing started" } : { seat: `${j!.key}'s kick-off`, did: w.jump.start(j!.key, words) };
    },
    confirm: () => { const n = w.jump.read(id); return n && (choice === "cancel" ? n.state === "cancelled" : n.state === "started" || n.state === "merged") ? `the jump of ${j!.key} reads ${n.state}` : null; },
  };
}
