// Done on a Needs you line (#163): it leaves the brief at once and sits under Cleared with when
// and his note; the director or project manager that said it hears once, in its inbox; the docs
// log keeps it; a later report that still says it doesn't bring it back; Undo does.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.TZ = "America/Los_Angeles";
const home = fs.mkdtempSync(path.join(os.tmpdir(), "ops-done-"));
process.env.OPS_HOME = home;
process.env.OPS_DOCS = path.join(home, "docs"); // never ~/.ops/docs
const docs = await import("../docs.ts");
const kit = await import("../doc-kit.ts");
const { unread } = await import("../inbox.ts");

let clock = Date.parse("2026-11-24T03:00:00Z");
const tick = () => new Date((clock += 60_000)).toISOString();
const report = (level: "director" | "pm", scope: string, needsLannon: string[], blocked: { what: string; on: string }[] = []) =>
  docs.standFromReport({ level, scope, health: "at-risk", headline: `${scope} stands here.`, needsLannon, blocked, at: tick() }, level === "pm" ? `Project manager · ${scope}` : "Director · Legal")!;
const brief = () => docs.docBrief("legal", "legal")!;
const mine = () => docs.waitingAll("legal").filter((w) => w.lannon).map((w) => w.what);

test("Done takes a Legal line off Needs you, keeps it under Cleared with the time and note, tells the director once, and logs it", () => {
  docs.newDoc("legal");
  report("director", "legal", ["Upload the signed NDA to Box", "Pick the tile height"], [{ what: "Infra #11832", on: "Ronnie" }]);
  assert.equal(brief().needs.length, 2);
  assert.equal(mine().length, 2);

  const r = docs.clearWaiting("legal", "legal", { what: "Upload the signed NDA to Box", note: "uploaded" }, "2026-11-24T04:15:00.000Z");
  assert.equal(r.seat, "director.legal");
  assert.equal(r.told, true);
  const b = brief();
  assert.deepEqual(b.needs.map((i) => i.text), ["Pick the tile height"], "off the list at once");
  assert.deepEqual(b.cleared.map((i) => [i.text, i.sub, i.clear?.note, i.clear?.still]), [["Upload the signed NDA to Box", "Done · you, Mon 23 Nov 8:15pm", "uploaded", undefined]]);
  // The counts drop by one: the doc's Needs you, the rail's "Waiting on me", its outline and its waiting page.
  assert.deepEqual(mine(), ["Pick the tile height"]);
  const m = docs.readDoc("legal", "legal")!;
  assert.equal(kit.openWaiting(m).length, 2, "the tile height and Ronnie's infra review");
  assert.match(docs.sectionHtml("legal", "legal", kit.WAITING_ID)!, /2 things waiting, 1 on Lannon\./);
  assert.equal(m.standing!.waiting!.length, 3, "the report itself is never rewritten");
  // One message, in the director's inbox, in plain words.
  const inbox = unread("director.legal");
  assert.equal(inbox.length, 1);
  assert.equal(inbox[0].from, "Lannon, via the doc");
  assert.match(inbox[0].text, /^From Lannon via the doc: done: Upload the signed NDA to Box \(uploaded\)\. Marked done Mon, Nov 23, 8:15 PM PT in legal\/legal\./);
  // Logged: who cleared what, and when.
  const log = docs.readLog("legal")[0];
  assert.deepEqual([log.by, log.did, log.doc, log.at > "2026"], ["lannon", "cleared", "legal/legal", true]);
  assert.match(log.what!, /Upload the signed NDA to Box \(uploaded\) · told director\.legal/);
  // Twice is refused; so is an item that isn't on the list.
  assert.throws(() => docs.clearWaiting("legal", "legal", { what: "Upload the signed NDA to Box" }), /already marked done/);
  assert.throws(() => docs.clearWaiting("legal", "legal", { what: "Something nobody said" }), /isn't on this doc's waiting list/);
  assert.equal(unread("director.legal").length, 1, "nothing more was sent");
});

test("a next report that still says it doesn't bring it back, and says so; Undo puts it back and the director hears", () => {
  report("director", "legal", ["upload the signed  NDA to box", "Pick the tile height"]);
  const b = brief();
  assert.deepEqual(b.needs.map((i) => i.text), ["Pick the tile height"], "matched by its words, whatever their case or spacing");
  assert.equal(b.cleared[0].clear?.still, "Director · Legal");
  assert.deepEqual(mine(), ["Pick the tile height"]);

  // A report that drops it: still cleared, and no "still in" note.
  report("director", "legal", ["Pick the tile height"]);
  assert.equal(brief().cleared[0].clear?.still, undefined);

  report("director", "legal", ["Upload the signed NDA to Box", "Pick the tile height"]);
  docs.clearWaiting("legal", "legal", { what: "Upload the signed NDA to Box", undo: true });
  assert.deepEqual(brief().needs.map((i) => i.text).sort(), ["Pick the tile height", "Upload the signed NDA to Box"]);
  assert.deepEqual(brief().cleared, []);
  assert.equal(docs.readDoc("legal", "legal")!.cleared, undefined);
  const said = unread("director.legal").at(-1)!;
  assert.match(said.text, /^From Lannon via the doc: not done after all: Upload the signed NDA to Box\./);
  assert.equal(docs.readLog("legal")[0].did, "uncleared");
  assert.throws(() => docs.clearWaiting("legal", "legal", { what: "Upload the signed NDA to Box", undo: true }), /isn't marked done/);
});

test("a project's line goes to its project manager's inbox, and the director's wording of it doesn't take its place", () => {
  docs.newDoc("legal", { name: "entapps-292", title: "LITT", project: "ENTAPPS-292" });
  report("pm", "ENTAPPS-292", ["Merge #171"]);
  report("director", "legal", ["Pick the tile height", "Merge #171 today"]);
  assert.deepEqual(brief().needs.map((i) => i.text).sort(), ["Merge #171", "Pick the tile height"], "the director's #171 shows once, from the project");
  const line = brief().needs.find((i) => i.text === "Merge #171")!;
  assert.deepEqual(line.clear, { doc: "legal/entapps-292", what: "Merge #171" });
  const r = docs.clearWaiting("legal", "entapps-292", { what: "Merge #171" });
  assert.equal(r.seat, "pm.ENTAPPS-292");
  assert.equal(unread("pm.ENTAPPS-292").length, 1);
  assert.deepEqual(brief().needs.map((i) => i.text), ["Pick the tile height"]);
  assert.deepEqual(mine(), ["Pick the tile height"]);
  assert.match(brief().cleared[0].sub!, /^Done · you, .* · ENTAPPS-292$/);
});
