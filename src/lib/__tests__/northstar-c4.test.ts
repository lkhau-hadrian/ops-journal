// An epic's north star at C4's levels (gh#392), as the blueprint is (gh#373): propose keeps the context, the
// containers and each part's container through approve, and an old north star without them still reads;
// the check refuses a part in no container and a part link across containers no container link draws;
// `ops northstar check` holds the links against a seeded repo's imports both ways; the Workshop's levels.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-ns-c4-"));
process.env.OPS_HOME = path.join(HOME, ".ops");
const { c4Views } = await import("../blueprint-c4.ts");
const { importGraph } = await import("../imports.ts");
const { c4Of, checkNorthStar, diffNorthStar, northDraft, partsLine } = await import("../northstar.ts");
const { approve, check, propose, Refused, show } = await import("../northstar-cli.ts");
type NorthStar = import("../northstar.ts").NorthStar;
type NorthStarIo = import("../northstar-cli.ts").NorthStarIo;

const EPIC = "ENTAPPS-702";
const REPO = path.join(HOME, "seed");
const git = (...a: string[]) => execFileSync("git", ["-C", REPO, ...a], { encoding: "utf8" }).trim();
fs.mkdirSync(REPO);
git("init", "-q");
for (const [f, s] of Object.entries({
  "api/src/store/db.ts": "export const db = 1;\n",
  "api/src/routes/deals.ts": 'import { db } from "../store/db.ts";\nexport const deals = db;\n',
  "api/src/rules/rules.ts": 'import { db } from "../store/db.ts";\nexport const rules = db;\n',
  "api/src/rules/limits.ts": 'import { db } from "../store/db.ts";\nexport const limits = db;\n',
  "web/src/client/fetch.ts": "export const get = (u: string) => fetch(u);\n",
  "web/src/pages/home.tsx": 'import { get } from "../client/fetch.ts";\nexport const home = get;\n',
})) { fs.mkdirSync(path.dirname(path.join(REPO, f)), { recursive: true }); fs.writeFileSync(path.join(REPO, f), s); }
git("add", "-A"); git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "seed");
const SHA = git("rev-parse", "--short", "HEAD");

const part = (id: string, container: string, files: string[]) => ({ id, label: id[0].toUpperCase() + id.slice(1), kind: "module", what: `The ${id}.`, files, container });
/**
 * Five parts in two containers, as `ops northstar draft` writes them (a container's deployables too). Drawn: routes → store and
 * pages → client (imported), client → routes (web to api, by HTTP: its container link carries it), store → routes (no import).
 * Not drawn: rules → store (two imports).
 */
const seeded = () => ({
  dept: "legal", repo: REPO, read_from: { commit: SHA, date: "2026-11-30" },
  design: {
    parts: [part("routes", "api", ["api/src/routes/deals.ts"]), part("store", "api", ["api/src/store/db.ts"]), part("rules", "api", ["api/src/rules/rules.ts", "api/src/rules/limits.ts"]),
      part("pages", "web", ["web/src/pages/home.tsx"]), part("client", "web", ["web/src/client/fetch.ts"])],
    links: [{ from: "routes", to: "store", label: "reads" }, { from: "pages", to: "client" }, { from: "client", to: "routes", label: "calls" }, { from: "store", to: "routes", label: "tells" }, { from: "routes", to: "bedrock" }],
    machines: [],
  },
  outside: [{ id: "bedrock", label: "Bedrock", what: "Reads the PDFs." }],
  containers: [{ id: "api", label: "The API", line: "Go · 1 program", what: "Serves the deals.", runs: "cmd/api", deployables: ["cmd/api"] }, { id: "web", label: "The web app", line: "web app", what: "Legal's screens.", runs: "npm run build", deployables: ["web app"] }],
  container_links: [{ from: "web", to: "api", label: "calls", why: "", via: ["web/src/client/fetch.ts"] }],
  context: { system: { id: "litt", label: "LITT", line: "Legal's intake", what: "Legal's intake." }, people: [{ id: "legal", label: "Legal", line: "reviews deals", what: "x" }],
    systems: [{ id: "bedrock", label: "Bedrock", line: "the models", what: "x" }], links: [{ from: "legal", to: "litt", label: "uses", why: "", via: [] }, { from: "litt", to: "bedrock", label: "asks", why: "", via: ["api/src/routes/deals.ts"] }] },
});
/** An old north star (before gh#392): no containers, no context. */
const old = () => {
  const d: Partial<ReturnType<typeof seeded>> = seeded();
  delete d.containers; delete d.container_links; delete d.context;
  for (const p of d.design!.parts as { container?: string }[]) delete p.container;
  return d;
};

function world() {
  let cur: NorthStar | null = null;
  const kept = new Map<number, NorthStar>(), copy = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
  const io: NorthStarIo = {
    now: () => "2026-11-30T18:00:00.000Z", read: () => (cur ? copy(cur) : null),
    version: (n) => (cur?.version === n && cur.status === "approved" ? copy(cur) : kept.get(n) ?? null),
    save: (ns) => { if (cur?.status === "approved" && cur.version < ns.version) kept.set(cur.version, copy(cur)); cur = copy(ns); },
    decide: () => {}, imports: (repo, sha) => importGraph(repo, sha),
  };
  return { io, cur: () => cur };
}
const refused = (fn: () => unknown, re: RegExp) => assert.throws(fn, (e: unknown) => e instanceof Refused && re.test((e as Error).message));
const errors = (raw: unknown) => checkNorthStar(raw).filter((f) => f.level === "error").map((f) => f.text);

test("north star C4: propose keeps the context, the containers, their links and each part's container through approve", () => {
  const w = world();
  propose(EPIC, seeded(), w.io);
  approve(EPIC, 1, "ok", w.io);
  const ns = w.cur()!;
  assert.equal(ns.status, "approved");
  assert.deepEqual(ns.containers, [{ id: "api", label: "The API", line: "Go · 1 program", what: "Serves the deals.", runs: "cmd/api" }, { id: "web", label: "The web app", line: "web app", what: "Legal's screens.", runs: "npm run build" }], "the draft's deployables aren't kept");
  assert.deepEqual(ns.container_links, seeded().container_links);
  assert.deepEqual(ns.context, seeded().context);
  assert.deepEqual(ns.design.parts.map((p) => p.container), ["api", "api", "api", "web", "web"]);
  assert.deepEqual(checkNorthStar(ns).filter((f) => f.level === "error"), []);
  assert.match(show(EPIC, w.io).text, /containers \(2\): api \(3 parts\), web \(2 parts\) · web → api\ncontext: Legal, Bedrock/);
  // v2 moves rules to the web app and adds a container: one part changed, one container more.
  const next = seeded(); next.design.parts[2].container = "web"; next.containers.push({ id: "jobs", label: "Jobs", line: "", what: "", runs: "cron", deployables: [] }); next.design.parts.push(part("sweep", "jobs", ["api/src/rules/limits.ts"]));
  next.design.parts[2].files = ["api/src/rules/rules.ts"];
  const d = diffNorthStar(ns, propose(EPIC, next, w.io, undefined, { dry: true }).northStar);
  assert.deepEqual([d.changed, d.containers], [["rules"], { added: ["jobs"], dropped: [] }]);
  assert.equal(partsLine(d), "+1 part (Sweep), 1 part changed, +1 container");
});

test("north star C4: an old one without containers still reads, proposes, approves and draws as one view of its parts", () => {
  const w = world();
  propose(EPIC, old(), w.io);
  approve(EPIC, 1, "ok", w.io);
  const ns = w.cur()!;
  assert.equal(ns.status, "approved");
  for (const k of ["containers", "container_links", "context"] as const) assert.equal(k in ns, false, `${k} isn't written for an old one`);
  assert.equal(ns.design.parts.some((p) => "container" in p), false);
  assert.deepEqual(c4Views(c4Of(ns)).map((v) => [v.id, v.boxes.length]), [["parts", 5]]);
  assert.doesNotMatch(show(EPIC, w.io).text, /containers|context:/);
});

test("north star C4: the check refuses a part in no container, and a part link across two containers no container link draws", () => {
  const w = world(), noHome = seeded();
  delete (noHome.design.parts[1] as { container?: string }).container;
  refused(() => propose(EPIC, noHome, w.io), /the north star is refused:\n- the part store names no container/);
  const across = seeded(); across.container_links = [];
  assert.deepEqual(errors(across), ["the link client → routes runs from web to api, and no container link does"]);
  const both = seeded(); both.design.parts[0].container = "nowhere"; both.containers.push({ id: "idle", label: "Idle", line: "", what: "", runs: "", deployables: [] });
  assert.deepEqual(errors(both), ["the part routes is in nowhere, which isn't a container", "the container idle holds no part"]);
  const noCx = seeded() as Partial<ReturnType<typeof seeded>>; delete noCx.context;
  assert.deepEqual(errors(noCx), ["the north star has containers but no context"]);
  assert.deepEqual(errors({ ...seeded(), containers: [{ id: "API", label: 1 }] }), ["containers isn't a list of { id: lower-case, label, line, what, runs }"]);
  assert.equal(w.cur(), null, "nothing refused is saved");
  // More parts in a container than the template draws at a level: a warning, not a refusal.
  const big = seeded(); for (let i = 0; i < 6; i++) big.design.parts.push(part(`extra${i}`, "api", []));
  assert.deepEqual(checkNorthStar(big).filter((f) => f.rule === "NS-C4-SIZE").map((f) => f.text), ["the container api holds 9 parts: the template draws 7 at most a level, so merge some or split the container"]);
});

test("north star C4: a plan's ask joins the container of the part it links to, unless it names one", () => {
  const w = world();
  propose(EPIC, seeded(), w.io); approve(EPIC, 1, "ok", w.io);
  const ask = (container?: string) => ({ id: "classify", label: "Box classification", kind: "module" as const, what: "Reads Box's label.", links: [{ from: "classify", to: "pages" }], why: "x", ...(container ? { container } : {}) });
  const draft = northDraft(w.cur()!, null, [ask()]) as { design: { parts: { id: string; container?: string }[] }; containers: unknown };
  assert.equal(draft.design.parts.find((p) => p.id === "classify")!.container, "web");
  assert.ok(draft.containers, "the draft carries the containers");
  assert.deepEqual(errors(draft), []);
  assert.deepEqual(errors(northDraft(w.cur()!, null, [ask("api")])), ["the link classify → pages runs from api to web, and no container link does"]);
});

test("ops northstar check, both ways on a seeded repo: a drawn link no import backs is refused; an import across parts no link draws is listed with its count", () => {
  const w = world();
  propose(EPIC, seeded(), w.io);
  assert.throws(() => check(EPIC, w.io), (e: Error) => {
    assert.ok(e instanceof Refused);
    assert.match(e.message, /the link store → routes \(tells\) is drawn but not in the code: no file of store imports one of routes \(1 import run the other way\)/);
    assert.doesNotMatch(e.message, /client → routes/, "a web app calling its server isn't an import: its container link carries it");
    assert.match(e.message, /1 pairs of parts import each other with no link drawn \(2 imports at [0-9a-f]{7}\)/);
    assert.match(e.message, /\n {3}2 {2}rules → store, in the code but not drawn \(api\/src\/rules\/limits\.ts → api\/src\/store\/db\.ts\)/);
    return true;
  });
  const fixed = seeded(); fixed.design.links = fixed.design.links.filter((l) => l.from !== "store");
  propose(EPIC, fixed, w.io);
  const r = check(EPIC, w.io);
  assert.deepEqual(r.links, { between_parts: 3, backed: 2, imports: 2 });
  assert.deepEqual(r.in_code_not_drawn, [{ from: "rules", to: "store", imports: 2, first: "api/src/rules/limits.ts → api/src/store/db.ts" }]);
  // A C4 link carried by a file the repo hasn't got, and a repo that isn't here.
  const gone = structuredClone(fixed); gone.container_links[0].via = ["web/src/gone.ts"];
  refused(() => propose(EPIC, gone, w.io), /the container link web → api is carried by web\/src\/gone\.ts, which runs in neither/);
  gone.design.parts[4].files.push("web/src/gone.ts");
  propose(EPIC, gone, w.io);
  refused(() => check(EPIC, w.io), /- the container link web → api is carried by web\/src\/gone\.ts, which isn't in the repo at [0-9a-f]{7}/);
  refused(() => check(EPIC, w.io, path.join(HOME, "nowhere")), /can't read .*nowhere at [0-9a-f]{7}/);
});

test("the Workshop's levels: context, containers, then each container's parts, a click down each, the path back up", () => {
  const w = world();
  propose(EPIC, seeded(), w.io);
  const vs = c4Views(c4Of(w.cur()!));
  assert.deepEqual(vs.map((v) => [v.id, v.level, v.up ?? null, v.boxes.map((b) => b.id)]), [
    ["context", 1, null, ["legal", "litt", "bedrock"]],
    ["containers", 2, "context", ["api", "web"]],
    ["c:api", 3, "containers", ["routes", "store", "rules"]],
    ["c:web", 3, "containers", ["pages", "client"]],
  ]);
  assert.equal(vs[0].boxes.find((b) => b.id === "litt")!.down, "containers");
  assert.deepEqual(vs[1].boxes.map((b) => b.down), ["c:api", "c:web"]);
  assert.deepEqual(vs[3].laid.edges.map((e) => `${e.from}>${e.to}`), ["pages>client"], "a level draws only the links inside it");
  for (const v of vs) assert.ok(v.boxes.length <= (v.level === 1 ? 8 : 7));
});

test("a container link may run to an outside system of the context: checked to run in its container, and drawn at level 2 beside the containers", () => {
  const s = seeded(); s.container_links.push({ from: "api", to: "bedrock", label: "asks AWS Bedrock", why: "", via: ["api/src/routes/deals.ts"] });
  assert.deepEqual(errors(s), []);
  const vs = c4Views(c4Of(propose(EPIC, s, world().io, undefined, { dry: true }).northStar));
  assert.deepEqual(vs[1].boxes.map((b) => [b.id, b.look]), [["api", "plain"], ["web", "plain"], ["bedrock", "ext"]]);
  s.container_links.at(-1)!.via = ["web/src/client/fetch.ts"];
  assert.deepEqual(errors(s), ["the container link api → bedrock is carried by web/src/client/fetch.ts, which doesn't run in api"]);
  s.container_links.at(-1)!.to = "jira";
  assert.deepEqual(errors(s), ["the container link api → jira names a container that isn't one"]);
});
