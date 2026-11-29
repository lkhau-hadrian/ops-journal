// The kick-off's parts (gh#193 193-4): what the PM's own records give the Planner about a ticket, and nothing else.
import assert from "node:assert/strict";
import test from "node:test";
import type { Report } from "../chain.ts";
import type { DocMeta, Section } from "../docs-types.ts";
import { assemble } from "../kickoff.ts";
import { names, readKickoffParts, SlowSource, type KickoffReaders, type Timing } from "../kickoff-read.ts";
import type { Ping } from "../pings.ts";

const sec = (id: string, o: Partial<Section>): Section => ({ id, title: id, kind: "log", added: "2026-11-20T10:00:00Z", by: "pm", versions: [], ...o });
const DOC = { id: "entapps-292", dept: "legal", project: "ENTAPPS-292", title: "My Legal Requests", status: "running", order: "newest-top", created: "x",
  standing: { at: "2026-11-28T09:00:00Z", by: "pm", outlook: "on track", waiting: [{ what: "ENTAPPS-214: which folders first", on: "Legal" }, { what: "Demo time with Christen", on: "Lannon" }] },
  sections: [
    sec("s1", { title: "Box folders", chapter: "decisions", key: "ENTAPPS-214", line: "only the legal group's folders", added: "2026-11-21T10:00:00Z" }),
    sec("s2", { title: "Scan notes", chapter: "notes", line: "ENTAPPS-901 lists files first", added: "2026-11-25T10:00:00Z" }),
    sec("s3", { title: "ENTAPPS-2140 is another ticket", chapter: "notes" }),
    sec("s4", { title: "ENTAPPS-214 old", chapter: "notes", deleted: "x" }),
  ] } as unknown as DocMeta;
const REPORT = { level: "pm", scope: "ENTAPPS-292", at: "2026-11-28T18:00:00Z", by: "agent", health: "on-track", headline: "On track; the folder work is next", moved: ["ENTAPPS-313 merged"], next: ["ENTAPPS-214's scan, once the MVP merges"], blocked: [{ what: "ENTAPPS-214 folders", on: "Security" }], needsLannon: [], due: "x" } as unknown as Report;
const r: KickoffReaders = {
  ticket: (key) => ({ key, title: "Keep non-NDAs out of Box folders", status: "In Progress", due: "2026-11-27", url: `https://jira/${key}`, description: "d" }),
  subtasks: () => [{ key: "ENTAPPS-901", title: "List the folders", status: "To Do", open: true, criteria: ["AC-1: lists them"] }],
  doc: (dept, epic) => (dept === "legal" && epic === "entapps-292" ? DOC : null),
  pings: () => [{ id: "p", ts: "x", kind: "question", key: "ENTAPPS-214", dept: "legal", title: "The task lead needs you on ENTAPPS-214" }, { id: "q", ts: "x", kind: "stuck", key: "ENTAPPS-214", dept: "legal", title: "seen already", seen: "y" }] as Ping[],
  decisions: () => ['- 2026-11-26 · "Scan nightly?" → (a) Yes (Lannon)'],
  prs: (keys) => (keys.includes("ENTAPPS-901") ? [{ repo: "hadrian/legal-box", number: 41, title: "ENTAPPS-901 list folders", url: "u41", waits: "open" }] : []),
  report: () => REPORT,
};
const where = { dept: "legal", epic: "ENTAPPS-292" };

test("a key is named whole: ENTAPPS-214 is not ENTAPPS-2140", () => {
  assert.equal(names("about ENTAPPS-214, the scan", ["ENTAPPS-214"]), true);
  assert.equal(names("ENTAPPS-2140 is another", ["ENTAPPS-214"]), false);
  assert.equal(names("XENTAPPS-214", ["ENTAPPS-214"]), false);
});

test("193-4: the PM's part is its own records on the ticket and its sub-tasks, newest first; what's deleted, seen or about others stays out", async () => {
  const p = await readKickoffParts("ENTAPPS-214", where, r);
  assert.deepEqual(p.pm.doc.map((d) => [d.title, d.url]), [["Scan notes", "/docs/legal/entapps-292#s=s2"], ["Box folders", "/docs/legal/entapps-292#s=s1"]]);
  assert.deepEqual(p.pm.standing, { headline: "On track; the folder work is next", outlook: "on track", at: "2026-11-28T18:00:00Z" });
  assert.deepEqual(p.pm.waiting, [{ what: "ENTAPPS-214: which folders first", on: "Legal", from: "doc" }, { what: "The task lead needs you on ENTAPPS-214", on: "Lannon", from: "needs-you" }]);
  assert.deepEqual(p.pm.report, ["ENTAPPS-214's scan, once the MVP merges", "ENTAPPS-214 folders (on Security)"]);
  assert.deepEqual(p.pm.prs.map((x) => x.number), [41]);
  assert.equal(p.pm.decisions.length, 1);
  assert.deepEqual(p.subtasks[0].criteria, ["AC-1: lists them"]);
});

test("193-4: a ticket in no project has no PM part to read, said as empty, never guessed", async () => {
  const p = await readKickoffParts("ENTAPPS-214", { dept: "legal", epic: null }, r);
  assert.deepEqual([p.pm.epic, p.pm.doc, p.pm.standing, p.pm.report], [null, [], null, []]);
  assert.equal(p.pm.waiting.length, 1, "Needs you still says what waits on him for it");
});

test("193-4 AC: the same records give the same hash, whoever kicks it off", async () => {
  const ctx = await readKickoffParts("ENTAPPS-214", where, r);
  const pm = assemble({ key: "ENTAPPS-214", at: "2026-11-29T10:00:00Z", by: "pm", words: "let's work on 214", ...ctx });
  const ws = assemble({ key: "ENTAPPS-214", at: "2026-11-29T10:04:00Z", by: "workshop", words: "Lannon pressed Kick off in the Workshop", ...(await readKickoffParts("ENTAPPS-214", where, r)) });
  assert.equal(pm.hash, ws.hash);
});

const wait = <T>(ms: number, v: T) => new Promise<T>((ok) => setTimeout(() => ok(v), ms));

test("gh#320: the sources run at once, each timed by name, and where it sits can be a read of its own", async () => {
  const times: Timing[] = [];
  const slowish: KickoffReaders = { ...r, ticket: async (k) => { await wait(80, 0); return r.ticket(k); }, subtasks: async (k) => { await wait(80, 0); return r.subtasks(k); } };
  const t0 = performance.now();
  const p = await readKickoffParts("ENTAPPS-214", () => wait(80, where), slowish, { onTime: (t) => times.push(t) });
  assert.ok(performance.now() - t0 < 200, "the board, the ticket and its sub-tasks wait together, not one after another");
  assert.equal(p.pm.epic, "ENTAPPS-292");
  assert.deepEqual(times.map((t) => t.source).sort(), ["boards", "prs", "records", "subtasks", "ticket"]);
  assert.ok(times.every((t) => !t.late && t.label));
});

test("gh#320: a source past its budget fails the read by name and its time, never an empty error", async () => {
  const times: Timing[] = [];
  const stuck: KickoffReaders = { ...r, ticket: () => new Promise(() => {}) };
  await assert.rejects(readKickoffParts("ENTAPPS-214", where, stuck, { budgets: { ticket: 50 }, onTime: (t) => times.push(t) }), (e: unknown) => {
    assert.ok(e instanceof SlowSource);
    assert.equal(e.source, "ticket");
    assert.match(e.message, /^Jira: the ticket didn't answer in 0\.\d s$/);
    return true;
  });
  assert.deepEqual(times.filter((t) => t.late).map((t) => t.source), ["ticket"]);
});

test("gh#320: OPS_KICKOFF_SLOW=jira makes Jira's sources never answer, so the timeout names Jira", async () => {
  await assert.rejects(readKickoffParts("ENTAPPS-214", where, r, { slow: "jira", budgets: { ticket: 30, subtasks: 30 } }), /Jira: /);
});
