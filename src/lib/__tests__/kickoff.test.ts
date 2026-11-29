// The kick-off payload (gh#193 §2): the same context hashes the same whoever sends it, and the brief carries every part.
import assert from "node:assert/strict";
import test from "node:test";
import { assemble, kickoffHash, kickoffSection, KICKOFF_BYTES, KICKOFF_CAPS, type Kickoff } from "../kickoff.ts";

const parts = (o: Partial<Omit<Kickoff, "hash">> = {}): Omit<Kickoff, "hash"> => ({
  key: "ENTAPPS-999", at: "2026-11-28T21:41:00Z", by: "pm", words: "let's work on 999",
  ticket: { key: "ENTAPPS-999", title: "Matter-type filter", status: "In Progress", due: "2026-12-01", url: "https://jira/ENTAPPS-999", description: "d" },
  subtasks: [{ key: "ENTAPPS-1001", title: "API filter", status: "To Do", open: true, criteria: ["GET ?type=nda returns only NDAs"] }],
  pm: {
    epic: "ENTAPPS-292",
    doc: [{ title: "Matter types", chapter: "decisions", line: "matter types follow Legal's list in fields.ts", at: "2026-11-24T18:00:00Z", by: "pm", url: "/docs/legal/entapps-292#s1" }],
    standing: { headline: "On track; the filter is next after the MVP", outlook: "on track", at: "2026-11-28T18:00:00Z" },
    waiting: [{ what: "which matter types show first", on: "Legal", from: "doc" }],
    decisions: ['- 2026-11-26 · "Filter in the URL?" → (b) Yes (Lannon)'],
    prs: [],
    report: ["next: ENTAPPS-999's filter, once the MVP merges"],
  },
  ...o,
});

test("AC-1: from the PM or from the Workshop, the same context is the same payload", () => {
  const pm = assemble(parts()), ws = assemble(parts({ by: "workshop", words: "Lannon pressed Kick off in the Workshop", at: "2026-11-28T21:50:00Z" }));
  assert.equal(pm.hash, ws.hash);
  assert.match(pm.hash, /^[0-9a-f]{14}$/);
  // Key order doesn't matter; the context does.
  const p = parts();
  assert.equal(kickoffHash({ pm: p.pm, subtasks: p.subtasks, ticket: { ...p.ticket } }), pm.hash);
  assert.notEqual(assemble(parts({ pm: { ...p.pm, waiting: [] } })).hash, pm.hash);
});

test("each list is cut to its cap; the newest decisions are kept", () => {
  const many = parts({ pm: { ...parts().pm, doc: Array.from({ length: 12 }, (_, i) => ({ ...parts().pm.doc[0], title: `d${i}` })), decisions: Array.from({ length: 25 }, (_, i) => `- ${i}`) } });
  const k = assemble(many);
  assert.equal(k.pm.doc.length, KICKOFF_CAPS.doc);
  assert.deepEqual([k.pm.decisions.length, k.pm.decisions[0], k.pm.decisions.at(-1)], [20, "- 5", "- 24"]);
});

test("AC-1: the Planner's brief carries his words and every part of the PM's context; an empty one is said", () => {
  const L = kickoffSection(assemble(parts()), "~/.ops/plans/ENTAPPS-999.kickoff.json").join("\n");
  for (const s of ["let's work on 999", "by the project manager", "(project ENTAPPS-292)", "matter types follow Legal's list in fields.ts", "Where things stand (on track): On track", "which matter types show first (on Legal)", '"Filter in the URL?" → (b) Yes', "  (none open)", "once the MVP merges", "ENTAPPS-999.kickoff.json"]) assert.ok(L.includes(s), s);
  const bare = kickoffSection(assemble(parts({ pm: { epic: null, doc: [], standing: null, waiting: [], decisions: [], prs: [], report: [] } }))).join("\n");
  for (const s of ["(no project)", "the project manager's doc has nothing on this ticket", "nothing is waiting on this ticket", "no decisions yet", "its last report doesn't name this ticket"]) assert.ok(bare.includes(s), s);
});

test("the order of its lists doesn't change the hash; a long payload's brief keeps to about 4 kB and says what it left out", () => {
  const p = parts({ pm: { ...parts().pm, decisions: ["- a", "- b", "- c"], waiting: [{ what: "x", on: "Legal", from: "doc" }, { what: "y", on: "Lannon", from: "needs-you" }] } });
  const q = parts({ pm: { ...p.pm, decisions: ["- c", "- a", "- b"], waiting: [...p.pm.waiting].reverse() } });
  assert.equal(assemble(p).hash, assemble(q).hash);
  const long = assemble(parts({ pm: { ...parts().pm, decisions: Array.from({ length: 20 }, (_, i) => `- ${i} ${"x".repeat(300)}`) } }));
  assert.equal(long.pm.decisions.length, 20, "the payload keeps every decision");
  const L = kickoffSection(long, "~/.ops/plans/ENTAPPS-999.kickoff.json").join("\n");
  assert.ok(L.length <= KICKOFF_BYTES, `${L.length}`);
  assert.match(L, /\(\d+ older lines left out here to keep this short\)/);
  assert.ok(L.includes("- 19 "), "the newest decision stays");
});
