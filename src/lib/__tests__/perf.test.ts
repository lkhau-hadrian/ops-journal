// The latency budget (gh#390) against seeded fake servers: one route slowed past its budget is flagged over, one
// more than 25% slower than base is flagged slower, a failing one is failed; the checked-in budget names the
// issue's seven paths; the scratch copy of ~/.ops leaves out every credential.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BUDGET_FILE, busy, fill, measure, median, parseBudget, rows, speedLines, table, type Budget, type Target } from "../perf.ts";
import { copied, perfEnv, scratchOps } from "../perf-app.ts";

/** A fake app: each path answers after its delay; a path not listed is a 404. */
async function fake(delays: Record<string, number>): Promise<{ port: number; seen: string[]; close: () => void }> {
  const seen: string[] = [];
  const s = http.createServer((req, res) => {
    seen.push(req.url!);
    const d = delays[decodeURIComponent(req.url!.split("?")[0])];
    if (d === undefined) { res.writeHead(404); return res.end(); }
    setTimeout(() => { res.writeHead(200, { "content-type": "application/json" }); res.end("{}"); }, d);
  });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return { port: (s.address() as { port: number }).port, seen, close: () => s.close() };
}

/** A fake app under ETags (gh#395): /api/e answers 304 to its current ETag; its answer changes after the `changeAt`th ask. */
async function tagged(changeAt: number): Promise<{ port: number; seen: (string | undefined)[]; close: () => void }> {
  const seen: (string | undefined)[] = [];
  let n = 1;
  const s = http.createServer((req, res) => {
    const inm = req.headers["if-none-match"] as string | undefined, tag = `"v${n}"`;
    seen.push(inm);
    if (seen.length === changeAt) n++;
    if (inm === tag) { res.writeHead(304, { etag: tag }); return res.end(); }
    res.writeHead(200, { "content-type": "application/json", etag: tag }); res.end(`{"n":${n}}`);
  });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  return { port: (s.address() as { port: number }).port, seen, close: () => s.close() };
}

/** A tree whose `ops` sleeps the ms it's given. */
const tree = () => {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), "perf-tree-"));
  fs.mkdirSync(path.join(t, "src", "cli"), { recursive: true });
  fs.writeFileSync(path.join(t, "src", "cli", "ops.ts"), "const ms = Number(process.argv[3]); setTimeout(() => process.exit(ms < 0 ? 2 : 0), Math.abs(ms));\n");
  return t;
};

const BUDGET: Budget = {
  samples: 3, apart_ms: 0, slower: 0.25, slower_min_ms: 10, keys: { KEY: "ENT-1", EPIC: "gh#9" },
  paths: [
    { id: "/api/fast", kind: "get", path: "/api/fast", ms: 200 },
    { id: "/api/slow", kind: "get", path: "/api/slow", ms: 60 },
    { id: "/api/w/<EPIC>", kind: "get", path: "/api/w/<EPIC>", ms: 500 },
    { id: "/page", kind: "page", path: "/page", ms: 100 },
    { id: "ops nap", kind: "cli", argv: ["nap", "<MS>"], ms: 1000 },
  ],
};

test("a route slowed past its budget is flagged over; the rest pass; the table says so", async () => {
  const app = await fake({ "/api/fast": 2, "/api/slow": 120, "/api/w/gh#9": 5, "/page": 1 });
  try {
    const t: Target = { port: app.port, tree: tree(), env: process.env };
    const [got] = await measure([t], { ...BUDGET, keys: { ...BUDGET.keys, MS: "20" } });
    const r = rows(BUDGET, got);
    assert.deepEqual(r.map((x) => [x.id, x.flag]), [["/api/fast", "pass"], ["/api/slow", "over"], ["/api/w/<EPIC>", "pass"], ["/page", "pass"], ["ops nap", "pass"]]);
    const slow = r.find((x) => x.id === "/api/slow")!;
    assert.ok(slow.ms! >= 120 && slow.ms! < 400, `slow median ${slow.ms}`);
    assert.equal(got.find((x) => x.id === "/api/slow")!.samples.length, 3);
    // One warm-up and three samples each; <EPIC> filled and encoded.
    assert.equal(app.seen.filter((u) => u === "/api/slow").length, 4);
    assert.equal(app.seen.filter((u) => u === "/api/w/gh%239").length, 4);
    const lines = table(r).split("\n");
    assert.match(lines[0], /^path\s+median\s+budget$/);
    assert.match(lines.find((l) => l.startsWith("/api/slow"))!, /^\/api\/slow\s+\d+ ms\s+60 ms {2}OVER$/);
    assert.match(lines.find((l) => l.startsWith("/api/fast"))!, /pass$/);
  } finally { app.close(); }
});

test("against base: more than 25% slower is flagged, a small change isn't, and a path base can't answer shows why", async () => {
  const head = await fake({ "/api/fast": 2, "/api/slow": 45, "/api/w/gh#9": 5, "/page": 1 });
  const base = await fake({ "/api/fast": 2, "/api/slow": 10, "/page": 1 });
  try {
    // The http paths only: a process's start time under a loaded machine is noise past 25%.
    const t = tree(), only = { ...BUDGET, paths: BUDGET.paths.filter((p) => p.kind !== "cli") };
    const [h, b] = await measure([{ port: head.port, tree: t, env: process.env }, { port: base.port, tree: t, env: process.env }], only);
    const r = rows(only, h, b);
    assert.deepEqual(r.map((x) => [x.id, x.flag]), [["/api/fast", "pass"], ["/api/slow", "slower"], ["/api/w/<EPIC>", "pass"], ["/page", "pass"]]);
    assert.ok(r[1].pct! > 25);
    assert.equal(r[2].base, null);
    assert.equal(r[2].baseWhy, "HTTP 404");
    const s = speedLines(r, 3);
    assert.equal(s[0], "- Speed: 1 of 4 paths flagged (warm median of 3, head against base)");
    assert.match(s[2], /^ {2}- `\/api\/slow` \d+ ms against \d+ ms \(\+\d+%\), budget 60 ms · \*\*slower than base\*\*$/);
    assert.equal(s[3], "  - `/api/w/<EPIC>` " + `${r[2].ms} ms against — (HTTP 404), budget 500 ms`);
    assert.match(table(r).split("\n")[0], /^path\s+median\s+base\s+change\s+budget$/);
    // A load past twice the cores is named on the line; a quiet machine isn't.
    assert.equal(speedLines(r, 3, "checkout", { avg: 25.3, cores: 10 })[0], "- Speed: 1 of 4 paths flagged (warm median of 3, head against base; head has no budget, so the checkout's; machine busy: load 25.3 on 10 cores, so a flag may be noise)");
    assert.equal(busy({ avg: 20, cores: 10 }), null);
  } finally { head.close(); base.close(); }
});

test("a path that errors is failed and stops sampling; a cli path's exit counts", async () => {
  const app = await fake({ "/api/fast": 1, "/page": 1 });
  try {
    const b: Budget = { ...BUDGET, paths: [BUDGET.paths[0], BUDGET.paths[1], BUDGET.paths[4]], keys: { MS: "-5" } };
    const [got] = await measure([{ port: app.port, tree: tree(), env: process.env }], b);
    const r = rows(b, got);
    assert.deepEqual(r.map((x) => [x.flag, x.why]), [["pass", undefined], ["failed", "HTTP 404"], ["failed", "exit 2: "]]);
    assert.equal(app.seen.filter((u) => u === "/api/slow").length, 1);
    assert.match(speedLines(r, 3)[2], /didn't answer \(HTTP 404\).*\*\*failed\*\*$/);
  } finally { app.close(); }
});

test("a revalidate path sends back its ETag and times the 304s; one that changed is taken again under the new ETag", async () => {
  const app = await tagged(2);
  try {
    const t: Target = { port: app.port, tree: tree(), env: process.env };
    const b: Budget = { ...BUDGET, paths: [{ id: "/api/e 304", kind: "get", path: "/api/e", ms: 100, revalidate: true }] };
    const [[r]] = await measure([t], b);
    assert.equal(r.why, undefined);
    assert.equal(r.samples.length, 3);
    // The warm-up asks with nothing; the first sample is a 304; the answer then changes, so the second is a 200 under
    // "v1", taken again under "v2" (a 304), and the third is a 304 under "v2".
    assert.deepEqual(app.seen, [undefined, `"v1"`, `"v1"`, `"v2"`, `"v2"`]);
  } finally { app.close(); }
});

test("a revalidate path whose route gives no ETag fails, saying so", async () => {
  const app = await fake({ "/api/fast": 1 });
  try {
    const t: Target = { port: app.port, tree: tree(), env: process.env };
    const [[r]] = await measure([t], { ...BUDGET, paths: [{ id: "x", kind: "get", path: "/api/fast", ms: 100, revalidate: true }] });
    assert.equal(r.ms, null);
    assert.equal(r.why, "no ETag to send back");
  } finally { app.close(); }
});

test("the checked-in budget: the issue's seven paths and limits, the Workshop's 304 (gh#395), and a bad file says which field", () => {
  const b = parseBudget(fs.readFileSync(path.join(import.meta.dirname, "..", "..", "..", BUDGET_FILE), "utf8"));
  assert.deepEqual(b.paths.map((p) => [p.id, p.ms]), [
    ["/api/flow", 1000], ["/api/workshop/<KEY>", 150], ["/api/roadmap/<EPIC>", 800], ["/api/director", 2500],
    ["/flow first byte", 500], ["ops kickoff <KEY> --dry", 5000], ["ops imports .", 1000], ["/api/workshop/<KEY> 304", 30],
  ]);
  assert.equal(b.paths.at(-1)!.revalidate, true);
  assert.equal(b.samples, 5);
  assert.equal(b.slower, 0.25);
  assert.deepEqual(fill(b.paths[2], { EPIC: "gh#362" }).path, "/api/roadmap/gh%23362");
  assert.deepEqual(fill(b.paths[5], { KEY: "ENT-9" }).argv, ["kickoff", "ENT-9", "--dry", "--because", "ops perf"]);
  assert.throws(() => parseBudget(JSON.stringify({ ...b, samples: 0 })), /samples must be a number ≥ 1/);
  assert.throws(() => parseBudget(JSON.stringify({ ...b, paths: [{ id: "x", kind: "get", path: "api", ms: 5 }] })), /x needs a path from \//);
  assert.equal(median([5, 1, 3]), 3);
  assert.equal(median([4, 1, 3, 2]), 3);
});

test("the scratch ~/.ops: no tokens, secrets, webhooks or symlinks; the env has no credentials, its home is the copy", () => {
  const real = fs.mkdtempSync(path.join(os.tmpdir(), "perf-real-ops-"));
  const put = (f: string, s = "x") => { fs.mkdirSync(path.dirname(path.join(real, f)), { recursive: true }); fs.writeFileSync(path.join(real, f), s); };
  for (const f of ["jira.token", "jira.url", "teams-digest.webhook", ".curl-123", "secrets/nexus.token", "digests/teams/webhook-entapps.url", "drafts/a/cert.pem", "app/state.json", "backups/docs/x.md", "artifacts/1/shot.png", "heartbeat.log"]) put(f);
  for (const f of ["projects.json", "tickets/001.json", "plans/ENT-1.json", "crew/ENT-1.json", "docs/legal/x/doc.json"]) put(f, "{}");
  fs.symlinkSync(path.join(real, "tickets"), path.join(real, "link"));
  const to = scratchOps(real);
  try {
    const all = (d: string, at = ""): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? all(path.join(d, e.name), `${at}${e.name}/`) : [`${at}${e.name}`]).sort();
    assert.deepEqual(all(to), ["crew/ENT-1.json", "digests/teams/", "docs/legal/x/doc.json", "drafts/a/", "plans/ENT-1.json", "projects.json", "tickets/001.json"].filter((f) => !f.endsWith("/")));
    assert.equal(copied("big.json", { isSymbolicLink: () => false, isFile: () => true, size: 9 << 20 } as fs.Stats), false);
    const env = (() => { const was = { ...process.env }; Object.assign(process.env, { JIRA_TOKEN: "t", PM_JIRA_TOKEN: "t", OPS_SEAT: "s", OPS_DOCS: real, ANTHROPIC_API_KEY: "k", GH_TOKEN: "g" }); try { return perfEnv(to, 4321); } finally { for (const k of Object.keys(process.env)) if (!(k in was)) delete process.env[k]; } })();
    assert.equal(env.OPS_HOME, to);
    assert.deepEqual([env.OPS_PREVIEW, env.MC_PORT, env.OPS_BOARD_URL, env.JIRA_URL, env.PM_JIRA_URL, env.GH_TOKEN], ["1", "4321", "http://127.0.0.1:4321", "http://127.0.0.1:9", "http://127.0.0.1:9", "g"]);
    for (const k of ["JIRA_TOKEN", "PM_JIRA_TOKEN", "OPS_SEAT", "OPS_DOCS", "ANTHROPIC_API_KEY"]) assert.equal(env[k], undefined, k);
  } finally { fs.rmSync(to, { recursive: true, force: true }); }
});
