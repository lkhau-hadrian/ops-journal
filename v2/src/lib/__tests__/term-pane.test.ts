// The live terminal pane's decisions (gh#152): what a close means, the wait before trying
// again, the tab's id, the clipboard text tmux hands over, and which links on its screen open (gh#164).
import assert from "node:assert/strict";
import test from "node:test";
import { CLOSE, GIVE_UP, LINK_RE, afterClose, backoff, osc52Text, shortPath, stateWord, viewId, webLink } from "../term-pane.ts";

test("a close: another tab's is taken or busy; everything else (ended, detached, a restart, a drop) tries again", () => {
  assert.equal(afterClose(CLOSE.taken), "taken");
  assert.equal(afterClose(CLOSE.busy), "busy");
  for (const c of [CLOSE.ended, CLOSE.detached, CLOSE.shutdown, 1000, 1005, 1006, 1011]) assert.equal(afterClose(c), "again", String(c));
});

test("trying again: quick at first, capped at 8 s, and the first retry well inside 5 s", () => {
  assert.equal(backoff(0), 300);
  assert.equal(backoff(1), 600);
  assert.ok(backoff(0) + backoff(1) + backoff(2) < 5000, "three tries inside 5 s");
  assert.equal(backoff(10), 8000);
  const total = Array.from({ length: GIVE_UP }, (_, i) => backoff(i)).reduce((a, b) => a + b, 0);
  assert.ok(total > 20_000 && total < 40_000, `gives up after about 30 s (${total} ms)`);
});

test("the tab's id survives a reload of that tab, and a store that throws still gets one", () => {
  const m = new Map<string, string>();
  const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  const a = viewId(store);
  assert.match(a, /^[a-z0-9]{24}$/);
  assert.equal(viewId(store), a, "the same tab, reloaded");
  m.set("mc-term-view", "../bad");
  assert.notEqual(viewId(store), "../bad", "a tampered value is replaced");
  const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
  assert.match(viewId(broken), /^[a-z0-9]{24}$/);
  assert.equal(viewId(broken), viewId(broken), "one id for the life of the page");
});

test("OSC 52: a copy is decoded (UTF-8 too); a read request or junk is ignored", () => {
  assert.equal(osc52Text(`c;${btoa("git push")}`), "git push");
  assert.equal(osc52Text(`;${Buffer.from("❯ ok", "utf8").toString("base64")}`), "❯ ok");
  assert.equal(osc52Text("c;?"), null, "never answers a clipboard read");
  assert.equal(osc52Text("c;not base64!"), null);
  assert.equal(osc52Text("c"), null);
});

test("the header's state reads the seat as the map does: stuck first", () => {
  assert.deepEqual(stateWord({ state: "working", stuck: "Waiting for a permission answer" }), { cls: "stuck", word: "Waiting for a permission answer" });
  assert.equal(stateWord({ state: "waiting", stuck: null })!.word, "Waiting on you");
  assert.equal(stateWord({ state: "off", stuck: null }), null);
  assert.equal(stateWord(null), null);
  assert.equal(shortPath("/Users/lannon.khau/repos/x"), "~/repos/x");
});

test("links on the screen: http and https, whole, without the sentence's punctuation; file: and javascript: stay text", () => {
  const found = (line: string) => line.match(new RegExp(LINK_RE.source, "g")) ?? [];
  const pr = "https://github.com/lkhau-hadrian/ops-journal/pull/166";
  assert.deepEqual(found(`see ${pr}.`), [pr]);
  assert.deepEqual(found(`(${pr})`), [pr]);
  assert.deepEqual(found("open http://localhost:3010/t/legal/ENTAPPS-292, then"), ["http://localhost:3010/t/legal/ENTAPPS-292"]);
  const bifrost = "https://bifrost.corp.hadrian.co/workspace/mcp-sessions/auth?flow=3f9c2a7e-1b4d-4c8a-9e2f-7a6b5c4d3e2f&state=eyJhbGciOiJIUzI1NiJ9.eyJzIjoxfQ.sig_part-AB12&redirect=%2Fdone";
  assert.deepEqual(found(`  Sign in: ${bifrost}`), [bifrost], "a long sign-in link with its query, whole");
  assert.deepEqual(found("file:///etc/passwd and javascript:alert(1) and ftp://x.y/z"), []);
  assert.equal(webLink(pr), pr);
  assert.equal(webLink("http://localhost:3010/"), "http://localhost:3010/");
  for (const no of ["javascript:alert(1)", "file:///etc/passwd", "data:text/html,hi", "not a url"]) assert.equal(webLink(no), null, no);
});
