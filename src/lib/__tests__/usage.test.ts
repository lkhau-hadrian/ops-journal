// The route hit counter (gh#402): a hit is one line in <home>/usage/<local day>.ndjson and nothing else is written; the
// query is dropped; browsers and tools are told apart; a write costs well under 1 ms of the request and never throws;
// the days read back and summed per route pattern; the v2 proxy only sees requests with no body or a small one.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { dayOf, readHits, recordHit, routeOf, summarise, usageDir } from "../usage.ts";

const CHROME = "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/140 Safari/537.36";
const settle = () => new Promise((r) => setTimeout(r, 50));
const tree = (d: string): string[] => fs.readdirSync(d, { recursive: true }).map(String).sort();

test("a hit is one line in usage/<day>.ndjson, and nothing else is written", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "usage-home-")), dir = usageDir({ OPS_HOME: home });
  const at = new Date(2026, 10, 30, 9, 15);
  recordHit("GET", "/api/flow?range=86400000&token=x", { ua: CHROME }, at, dir);
  recordHit("GET", "/t/legal/ENTAPPS-320", { ua: CHROME, rsc: "1" }, at, dir);
  recordHit("GET", "/flow", { ua: CHROME, rsc: "1", prefetch: "1" }, at, dir);
  recordHit("GET", "/api/pm/legal/board", { ua: "curl/8.7.1" }, at, dir);
  recordHit("GET", "/prs", { ua: "Mozilla/5.0 HeadlessChrome/140" }, at, dir);
  await settle();
  assert.deepEqual(tree(home), ["usage", "usage/2026-11-30.ndjson"]);
  const lines = fs.readFileSync(path.join(dir, "2026-11-30.ndjson"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(lines.map((l) => [l.p, l.a, l.k ?? null]).sort(), [
    ["/api/flow", "browser", null], ["/api/pm/legal/board", "tool", null], ["/flow", "browser", "prefetch"], ["/prs", "tool", null], ["/t/legal/ENTAPPS-320", "browser", "rsc"],
  ]);
  assert.ok(lines.every((l) => l.t === at.toISOString() && l.m === "GET" && !JSON.stringify(l).includes("token")));
});

test("a write costs the request well under 1 ms, and a broken folder never throws", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "usage-cost-")), dir = usageDir({ OPS_HOME: home });
  recordHit("GET", "/warm", { ua: CHROME }, new Date(), dir);
  await settle();
  const times: number[] = [];
  for (let i = 0; i < 2000; i++) { const t = performance.now(); recordHit("GET", `/api/flow?i=${i}`, { ua: CHROME }, new Date(), dir); times.push(performance.now() - t); }
  // The median and the mean: a busy machine can preempt any one call, which a tail percentile would blame on the counter.
  const mean = times.reduce((x, y) => x + y, 0) / times.length;
  times.sort((a, b) => a - b);
  const p50 = times[1000];
  assert.ok(p50 < 0.05 && mean < 1, `median ${p50.toFixed(4)} ms, mean ${mean.toFixed(4)} ms`);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(fs.readFileSync(path.join(dir, `${dayOf(new Date())}.ndjson`), "utf8").trim().split("\n").length, 2001);
  // The usage folder is a file: the append fails off the request, quietly.
  const bad = fs.mkdtempSync(path.join(os.tmpdir(), "usage-bad-"));
  fs.writeFileSync(path.join(bad, "usage"), "not a folder");
  assert.doesNotThrow(() => recordHit("GET", "/x", {}, new Date(), path.join(bad, "usage")));
  await settle();
  assert.equal(fs.readFileSync(path.join(bad, "usage"), "utf8"), "not a folder");
});

test("the last N days read back, and hits sum per route pattern, a literal segment beating a param", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "usage-read-")), now = new Date(2026, 10, 30, 12);
  const day = (back: number) => dayOf(new Date(2026, 10, 30 - back));
  const put = (back: number, hits: object[]) => fs.writeFileSync(path.join(dir, `${day(back)}.ndjson`), hits.map((h) => JSON.stringify(h)).join("\n") + "\n{torn");
  put(0, [{ t: "2026-11-30T20:00:00Z", m: "GET", p: "/docs/waiting", a: "browser" }, { t: "2026-11-30T20:01:00Z", m: "GET", p: "/docs/legal/legal", a: "browser", k: "rsc" }]);
  put(3, [{ t: "2026-11-27T20:00:00Z", m: "GET", p: "/api/pm/legal/board", a: "tool" }, { t: "2026-11-27T20:00:01Z", m: "GET", p: "/api/pm/finance/board", a: "tool" }]);
  put(9, [{ t: "2026-11-21T20:00:00Z", m: "GET", p: "/flow", a: "browser" }]);
  const r = readHits(7, dir, now);
  assert.deepEqual(r.days, [day(3), day(0)]);
  assert.equal(r.hits.length, 4);
  const rows = summarise(r.hits, ["/docs", "/docs/waiting", "/docs/[dept]/[doc]", "/api/pm/[...path]", "/flow"]);
  assert.deepEqual(rows.map((x) => [x.route, x.browser, x.tool, x.rsc]), [["/docs/[dept]/[doc]", 1, 0, 1], ["/docs/waiting", 1, 0, 0], ["/api/pm/[...path]", 0, 2, 0]]);
  assert.equal(routeOf("/t/mc/402", ["/t/[dept]/[key]", "/t/mc/[n]"]), "/t/mc/[n]");
  assert.equal(routeOf("/nowhere", ["/flow"]), "/nowhere");
});

test("the v2 proxy counts only in production, and only requests with no body or one under 1 MB", () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, "..", "..", "..", "v2", "src", "proxy.ts"), "utf8");
  assert.match(src, /NODE_ENV === "production"/);
  assert.match(src, /missing: \[\{ type: "header", key: "content-length" \}, \{ type: "header", key: "transfer-encoding" \}\]/);
  assert.match(src, /has: \[\{ type: "header", key: "content-length", value: "\\\\d\{1,6\}" \}\]/);
  assert.match(src, /return NextResponse\.next\(\);/);
});
