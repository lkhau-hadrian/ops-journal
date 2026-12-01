// gh#425 widened (ENTAPPS-831 S2, 30 Nov): once an item is Reviewer-approved, the heartbeat opens its PR itself
// through merge()'s checks and openPr, where the PM merges the repo; Lannon's repos keep his word. Each is said once.
import assert from "node:assert/strict";
import test from "node:test";
import { beatLoop, type LoopIo } from "../loop-beat.ts";
import { done, hand, review } from "../loop-cli.ts";
import { newLoop, type Loop } from "../build-loop.ts";
import type { Crew } from "../crew.ts";
import { pmMerges } from "../approvals.ts";
import { parsePrs } from "../prs.ts";

type C = Crew & { loop: Loop };
const fresh = (): C => ({ key: "ENTAPPS-831", workers: [], log: [], loop: newLoop("ENTAPPS-831", { repo: "/repos/litt", worktree: "/repos/litt-entapps-831", base: "abc" }) });

function world(auto: boolean) {
  const open = new Set<string>(["wezterm:lead"]); let n = 0;
  const opened: { title: string; body: string }[] = [], lead: { text: string; key: string }[] = [], pings: string[] = [];
  let head = "b7351f0aaaa", fail: string | null = null;
  const io: LoopIo = {
    spawn: () => { const s = `wezterm:${++n}`; open.add(s); return s; },
    tell: (s) => open.has(s),
    alive: (s) => !!s && open.has(s),
    close: (s) => { if (s) open.delete(s); },
    brief: (role, item) => `${role} brief ${item.key}`,
    openPr: (title, body) => { if (fail) throw new Error(fail); opened.push({ title, body }); return { number: 470, url: "https://github.com/Hadrian-MTV/litt/pull/470" }; },
    baseOnMain: () => ({ ok: true, basedOn: null }),
    ping: (p) => pings.push(p.title),
    nudge: () => {},
    toLead: (text, key) => { lead.push({ text, key }); return true; },
    head: () => head,
    prState: () => ({ state: "open", mergedAt: null }),
    reset: () => ({ tag: null, leftovers: false }),
    lead: () => "wezterm:lead",
    ...(auto ? { autoPr: true, prText: (i) => ({ title: `[${i.key}] S2`, body: "b" }) } : {}),
    at: "2026-11-30T18:10:00.000Z",
  };
  return { io, opened, lead, pings, setHead: (h: string) => { head = h; }, failWith: (w: string | null) => { fail = w; } };
}

/** S2 approved at b7351f0, no PR yet. */
function approvedItem(c: C, io: LoopIo) {
  hand(c, "ENTAPPS-833", { lead: false }, io);
  done(c, "ENTAPPS-833", { summary: "S2", tests: "npm test: pass", report: "/r", outcome: "shipped" }, io);
  review(c, "ENTAPPS-833", "approve", "ok", io);
}
const opens = (c: C) => c.log.filter((e) => /opened PR #470/.test(e.text));

test("AC-3: where the PM merges, one beat opens the approved item's PR; the item is pr-open, logged once; the next beat opens nothing", () => {
  const c = fresh(), w = world(true);
  approvedItem(c, w.io);
  beatLoop(c, w.io);
  const i = c.loop.items[0];
  assert.deepEqual([i.state, i.pr?.number, i.pushed?.sha, w.opened.length], ["pr-open", 470, "b7351f0aaaa", 1]);
  assert.deepEqual(w.opened[0], { title: "[ENTAPPS-833] S2", body: "b" });
  assert.equal(opens(c).length, 1);
  assert.match(opens(c)[0].text, /^Mission Control \(the PM merges this repo\) opened PR #470 for ENTAPPS-833/);
  assert.ok(w.pings.includes("ENTAPPS-833 · PR #470 open"));
  beatLoop(c, { ...w.io, at: "2026-11-30T18:20:00.000Z" });
  assert.deepEqual([w.opened.length, opens(c).length], [1, 1]);
});

test("AC-4: Lannon's repos (merge-is-his.json) and Mission Control's own: the beat opens nothing; the item waits for his word", () => {
  const c = fresh(), w = world(false);
  approvedItem(c, w.io);
  beatLoop(c, w.io);
  assert.deepEqual([c.loop.items[0].state, c.loop.items[0].pr, w.opened.length], ["in review", undefined, 0]);
  const his = new Set(["hadrian-mtv/infra", "hadrian-mtv/charts"]), mc = "lkhau-hadrian/ops-journal";
  assert.equal(pmMerges("Hadrian-MTV/litt", his, mc), true);
  assert.equal(pmMerges("Hadrian-MTV/infra", his, mc), false);
  assert.equal(pmMerges("Hadrian-MTV/Charts", his, mc), false);
  assert.equal(pmMerges("lkhau-hadrian/ops-journal", his, mc), false);
  assert.equal(pmMerges("", his, mc), false, "a worktree whose repo can't be told opens nothing");
});

test("AC-5: a refused open (gh failed) is logged and the task lead told once per head; a new head tries again", () => {
  const c = fresh(), w = world(true);
  approvedItem(c, w.io);
  w.failWith("pushed agent/entapps-831, but gh pr create failed: HTTP 502");
  beatLoop(c, w.io);
  beatLoop(c, { ...w.io, at: "2026-11-30T18:20:00.000Z" });
  const i = c.loop.items[0];
  assert.deepEqual([i.state, i.autoPr?.head, w.lead.length], ["in review", "b7351f0aaaa", 1]);
  assert.equal(w.lead[0].key, "auto-pr:ENTAPPS-833:b7351f0aaaa");
  assert.match(w.lead[0].text, /ENTAPPS-833 is approved, but its PR couldn't be opened: pushed agent\/entapps-831, but gh pr create failed: HTTP 502/);
  assert.equal(c.log.filter((e) => e.text.startsWith("Mission Control couldn't open ENTAPPS-833's PR")).length, 1);
  // only the PR assets since the approved head: still the reviewed work, so the next head tries again and opens
  w.failWith(null); w.setHead("c0ffee0bbbb"); w.io.touchedSince = () => ["docs/pr-assets/entapps-833/after.png"];
  beatLoop(c, { ...w.io, at: "2026-11-30T18:30:00.000Z" });
  assert.deepEqual([i.state, i.pr?.number, i.autoPr], ["pr-open", 470, undefined]);
});

test("AC-5: merge()'s own checks hold for the beat too: a head past the approved one opens nothing and is said once", () => {
  const c = fresh(), w = world(true);
  approvedItem(c, w.io);
  w.setHead("deadbee0ccc"); w.io.touchedSince = () => ["src/app.ts"];
  beatLoop(c, w.io); beatLoop(c, { ...w.io, at: "2026-11-30T18:20:00.000Z" });
  assert.deepEqual([c.loop.items[0].state, w.opened.length, w.lead.length], ["in review", 0, 1]);
  assert.match(w.lead[0].text, /the verdict is stale/);
});

test("a stacked step waiting on its base: said once, opened by the beat once that base merges", () => {
  const c = fresh(), w = world(true);
  approvedItem(c, w.io);
  let hold: string | null = "S2 is built on S1 (PR #469), not merged yet: its PR opens against main once that merges";
  w.io.prHold = () => hold;
  beatLoop(c, w.io); beatLoop(c, { ...w.io, at: "2026-11-30T18:20:00.000Z" });
  assert.deepEqual([w.opened.length, w.lead.length, c.log.filter((e) => e.text.includes("opens its PR once it can")).length], [0, 0, 1]);
  hold = null;
  beatLoop(c, { ...w.io, at: "2026-11-30T18:30:00.000Z" });
  assert.deepEqual([c.loop.items[0].state, w.opened.length], ["pr-open", 1]);
});

test("a parked ticket (gh#436, ENTAPPS-320 S5/S7): its approved item gets no PR opened, and a hand-opened PR on its branch gets nothing pushed", () => {
  const c = fresh(), w = world(true);
  approvedItem(c, w.io);
  c.plan = { since: "2026-11-30T16:00:00.000Z", because: "planned", parked: { at: "2026-11-30T17:00:00.000Z", because: "hold the charts changes locally", by: "lannon" } };
  const pushes: unknown[] = [];
  w.io.pushFix = (o) => { pushes.push(o); return "b7351f0aaaa"; };
  beatLoop(c, w.io); beatLoop(c, { ...w.io, at: "2026-11-30T18:20:00.000Z" });
  assert.deepEqual([c.loop.items[0].state, c.loop.items[0].pr, w.opened.length, pushes.length, w.lead.length], ["in review", undefined, 0, 0, 0]);
  w.io.prsNaming = () => parsePrs(JSON.stringify([{ number: 471, title: "S5 charts", url: "https://github.com/o/r/pull/471", headRefName: "agent/entapps-831", baseRefName: "main", isDraft: false, state: "OPEN", createdAt: "2026-11-30T18:25:00Z", updatedAt: "2026-11-30T18:25:00Z", mergedAt: null }]), "o/r", false);
  c.loop.items[0].started = "2026-11-30T18:00:00.000Z";
  beatLoop(c, { ...w.io, at: "2026-11-30T18:30:00.000Z" });
  assert.deepEqual([c.loop.items[0].pr?.number, pushes.length, w.opened.length], [471, 0, 0], "adopted, but nothing pushed while parked");
});
