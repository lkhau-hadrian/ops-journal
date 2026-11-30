// ops northstar draft (gh#381): a seeded Go and TS repo gives the expected parts, links with their counts,
// outside things and C4 levels; read from the sha, never the work tree; written to the draft only, and
// the draft passes `ops northstar propose --dry`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-nsdraft-"));
process.env.OPS_HOME = path.join(HOME, ".ops");
const { readDraft, goPackageSentence, readmeSentence, TODO } = await import("../northstar-draft.ts");
const { checkNorthStar } = await import("../northstar.ts");
const { importCheck } = await import("../blueprint-c4.ts");
const { importGraph, importsCacheDir } = await import("../imports.ts");

const REPO = path.join(HOME, "shop"), OPS = path.join(import.meta.dirname, "..", "..", "cli", "ops.ts");
const git = (...a: string[]) => execFileSync("git", ["-C", REPO, ...a], { encoding: "utf8" }).trim();
const write = (files: Record<string, string>) => { for (const [f, s] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(REPO, f)), { recursive: true }); fs.writeFileSync(path.join(REPO, f), s); } };
const M = "example.com/shop/backend";

fs.mkdirSync(REPO);
git("init", "-q");
write({
  "README.md": "# Shop\n\nA small shop: an API, a worker and a storefront. More below.\n",
  "Dockerfile": "FROM golang AS api\nCOPY backend/ .\nFROM node AS web\nCOPY web/ .\n",
  "backend/go.mod": `module ${M}\n\ngo 1.22\n\nrequire github.com/jackc/pgx/v5 v5.0.0\n`,
  "backend/cmd/api/main.go": `package main\n\nimport (\n\t"${M}/internal/api"\n\t"${M}/internal/config"\n)\n\nfunc main() { api.Serve(config.Load()) }\n`,
  "backend/cmd/worker/main.go": `package main\n\nimport "${M}/internal/jobs"\n\nfunc main() { jobs.Run() }\n`,
  "backend/internal/api/doc.go": "// Package api serves the shop's HTTP API. It is the only door in.\npackage api\n",
  "backend/internal/api/routes.go": `package api\n\nimport (\n\t"${M}/internal/box"\n\t"${M}/internal/store"\n)\n\nfunc Serve(any) { store.Orders(); box.Put() }\n`,
  "backend/internal/api/routes_test.go": `package api\n\nimport (\n\t"testing"\n\t"${M}/internal/jobs"\n)\n\nfunc TestServe(t *testing.T) { jobs.Run() }\n`,
  "backend/internal/store/store.go": `// Package store keeps orders in Postgres.\npackage store\n\nimport "github.com/jackc/pgx/v5"\n\nvar _ = pgx.Connect\n`,
  "backend/internal/store/orders.go": "package store\n\nfunc Orders() {}\n",
  "backend/internal/box/box.go": `package box\n\nconst base = "https://api.box.com/2.0" // files live here\n\nfunc Put() {}\n`,
  "backend/internal/jobs/jobs.go": `package jobs\n\nimport (\n\t"github.com/aws/aws-sdk-go-v2/service/bedrockruntime"\n\t"${M}/internal/store"\n)\n\nvar _ = bedrockruntime.New\n\nfunc Run() { store.Orders() }\n`,
  "backend/internal/config/config.go": `package config\n\nimport "os"\n\nfunc Load() string { return os.Getenv("OKTA_ISSUER") }\n`,
  "web/package.json": JSON.stringify({ name: "web", scripts: { dev: "vite", build: "vite build" }, dependencies: { react: "19", "@okta/okta-auth-js": "7" } }),
  "web/README.md": "# Web\n\n[![ci](https://x/badge.svg)](https://x)\n\nThe shop's storefront, in React. It talks to the API.\n",
  "web/src/main.tsx": `import { Home } from "./pages/Home";\nimport { get } from "./api/client";\nimport React from "react";\n`,
  "web/src/pages/Home.tsx": `import { get } from "../api/client";\nexport const Home = () => get();\n`,
  "web/src/pages/Orders.tsx": `import { get } from "../api/client";\nimport { Table } from "../components/Table";\nexport const Orders = () => Table(get());\n`,
  "web/src/api/client.ts": `import { token } from "../auth/okta";\nconst JIRA = "https://acme.atlassian.net/rest/api/3/issue";\nexport const get = () => fetch(JIRA, { headers: { a: token() } });\n`,
  "web/src/api/client.test.ts": `import { Home } from "../pages/Home";\nimport { get } from "./client";\n`,
  "web/src/auth/okta.ts": `import { OktaAuth } from "@okta/okta-auth-js";\nexport const token = () => new OktaAuth({}).getAccessToken();\n`,
  "web/src/components/index.ts": "// The shared table and form pieces every page uses.\nexport * from \"./Table\";\n",
  "web/src/components/Table.tsx": "// Not Box: api.box.com is only named in a comment here.\nexport const Table = (x: unknown) => x;\n",
});
git("add", "-A");
git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "seed");
const SHA = git("rev-parse", "HEAD");

// The work tree moves on after the commit: an import and a README the draft must never see.
fs.appendFileSync(path.join(REPO, "backend/internal/box/box.go"), `\nimport _ "${M}/internal/jobs"\n`);
fs.writeFileSync(path.join(REPO, "web/README.md"), "# Web\n\nA different storefront, only in the work tree.\n");
const STATUS = git("status", "--porcelain");

const d = readDraft(REPO, { epic: "SHOP-1", ref: SHA, at: "2026-11-30T00:00:00.000Z" });
const byId = new Map(d.design.parts.map((p) => [p.id, p]));

test("parts: each code root's modules and folders, with a kind, a sentence from its README or package comment, and its files; tests left out", () => {
  assert.deepEqual(d.design.parts.map((p) => [p.id, p.label, p.kind, p.container, p.files]), [
    ["cmd", "cmd", "cli", "backend", ["backend/cmd/api/main.go", "backend/cmd/worker/main.go"]],
    ["api", "api", "route", "backend", ["backend/internal/api/doc.go", "backend/internal/api/routes.go"]],
    ["store", "store", "store", "backend", ["backend/internal/store/orders.go", "backend/internal/store/store.go"]],
    ["components", "components", "ui", "web-app", ["web/src/components/Table.tsx", "web/src/components/index.ts"]],
    ["pages", "pages", "ui", "web-app", ["web/src/pages/Home.tsx", "web/src/pages/Orders.tsx"]],
    ["box", "box", "module", "backend", ["backend/internal/box/box.go"]],
    ["config", "config", "module", "backend", ["backend/internal/config/config.go"]],
    ["jobs", "jobs", "module", "backend", ["backend/internal/jobs/jobs.go"]],
    ["web", "web", "ui", "web-app", ["web/src/main.tsx"]],
    ["web-src-api", "api", "route", "web-app", ["web/src/api/client.ts"]],
    ["auth", "auth", "module", "web-app", ["web/src/auth/okta.ts"]],
  ]);
  assert.equal(byId.get("api")!.what, "api serves the shop's HTTP API.");
  assert.equal(byId.get("store")!.what, "store keeps orders in Postgres.");
  assert.equal(byId.get("components")!.what, "The shared table and form pieces every page uses.");
  assert.equal(byId.get("cmd")!.what, TODO);
  assert.deepEqual(d.drafted.todo, ["cmd", "pages", "box", "config", "jobs", "web", "web-src-api", "auth"]);
  assert.equal(d.drafted.tests_left_out, 2);
  assert.equal(d.drafted.areas, 11);
  assert.deepEqual(d.drafted.merged, []);
});

test("links: the imports between parts with their counts (a Go package import is one per file), tests never a link", () => {
  assert.deepEqual(d.design.links.map((l) => `${l.from}→${l.to}:${l.imports}`), [
    "api→store:2", "cmd→api:2", "jobs→store:2", "pages→web-src-api:2",
    "api→box:1", "auth→okta:1", "box→box-service:1", "cmd→config:1", "cmd→jobs:1", "config→okta:1",
    "jobs→bedrock:1", "pages→components:1", "store→postgres:1", "web→pages:1", "web→web-src-api:1", "web-src-api→auth:1", "web-src-api→jira:1",
  ]);
  // Every link between parts is backed by the imports, and every crossing is drawn.
  const g = importGraph(REPO, SHA), bp = { parts: d.design.parts.map((p) => ({ id: p.id, files: p.files.map((f) => ({ path: f })) })), links: d.design.links.map((l) => ({ ...l, label: "" })) };
  const c = importCheck(bp as never, g.edges.filter((e) => !/_test\.go$|\.test\.ts$/.test(e.from)));
  assert.deepEqual([c.unbacked, c.undrawn], [[], []]);
});

test("outside things: the clients the code imports or calls, a host named only in a comment not one; an id a part has taken gets -service", () => {
  assert.deepEqual(d.outside.map((o) => [o.id, o.label, o.files]), [
    ["box-service", "Box", ["backend/internal/box/box.go"]],
    ["okta", "Okta", ["backend/internal/config/config.go", "web/src/auth/okta.ts"]],
    ["bedrock", "AWS Bedrock", ["backend/internal/jobs/jobs.go"]],
    ["postgres", "Postgres", ["backend/internal/store/store.go"]],
    ["jira", "Jira", ["web/src/api/client.ts"]],
  ]);
});

test("C4: a container for each code root and what it runs; the context, the repo and its outside things", () => {
  assert.deepEqual(d.containers.map(({ id, label, line, what, deployables }) => ({ id, label, line, what, deployables })), [
    { id: "backend", label: "backend", line: "Go · 2 programs · Dockerfile", what: TODO, deployables: ["cmd/api", "cmd/worker", "Dockerfile"] },
    { id: "web-app", label: "web", line: "web app · Dockerfile", what: "The shop's storefront, in React.", deployables: ["web app (npm run build)", "Dockerfile"] },
  ]);
  assert.equal(d.context.system.id, "shop");
  assert.equal(d.context.system.line, "A small shop: an API, a worker and a storefront.");
  assert.deepEqual(d.context.systems.map((s) => s.id), ["box-service", "okta", "bedrock", "postgres", "jira"]);
  assert.deepEqual(d.context.links.map((l) => `${l.from}→${l.to}`), ["shop→box-service", "shop→okta", "shop→bedrock", "shop→postgres", "shop→jira"]);
});

test("read from the sha only: the work tree's new import and README are never seen, and the work tree is left as it was", () => {
  assert.equal(d.read_from.commit, SHA);
  assert.ok(!d.design.links.some((l) => l.from === "box" && l.to === "jobs"));
  assert.equal(git("status", "--porcelain"), STATUS);
});

test("merged to at most max: smallest first, into what it shares most imports with in its own code root; every file still in one part", () => {
  const m = readDraft(REPO, { epic: "SHOP-1", ref: SHA, at: d.drafted.at, max: 4 });
  assert.equal(m.design.parts.length, 4);
  const files = m.design.parts.flatMap((p) => p.files).sort();
  assert.deepEqual(files, d.design.parts.flatMap((p) => p.files).sort());
  for (const p of m.design.parts) assert.equal(new Set(p.files.map((f) => f.split("/")[0])).size, 1, `${p.id} spans two code roots`);
  assert.ok(m.drafted.merged.length > 0);
  assert.deepEqual(m.design.links.filter((l) => l.from === l.to), []);
  const c = importCheck({ parts: m.design.parts.map((p) => ({ id: p.id, files: p.files.map((f) => ({ path: f })) })), links: m.design.links.map((l) => ({ ...l, label: "" })) } as never, importGraph(REPO, SHA).edges.filter((e) => !/_test\.go$|\.test\.ts$/.test(e.from)));
  assert.deepEqual([c.unbacked, c.undrawn], [[], []]);
});

test("the draft passes the north star's own check", () => {
  assert.deepEqual(checkNorthStar(JSON.parse(JSON.stringify(d))).filter((f) => f.level === "error"), []);
});

test("the words: a README's first plain sentence past its badges; a Go package comment", () => {
  assert.equal(readmeSentence("# X\n\n[![b](u)](v)\n\n> a quote\n\nDoes the **thing**, see [docs](d). Then more."), "Does the thing, see docs.");
  assert.equal(readmeSentence("# Only a heading\n"), null);
  assert.equal(goPackageSentence("//go:build linux\n\n// Package box talks to Box.\n// More here.\npackage box\n"), "box talks to Box.");
  assert.equal(goPackageSentence("// a stray comment\npackage box\n"), null);
});

test("ops northstar draft writes the draft only, never the north star; a second draft needs --force; the draft passes propose --dry", () => {
  const run = (...a: string[]) => execFileSync("node", ["--no-warnings", OPS, "northstar", ...a], { encoding: "utf8", env: { ...process.env, HOME, OPS_HOME: process.env.OPS_HOME, OPS_SEAT: "", OPS_ROLE: "", OPS_WORKER: "" }, cwd: REPO, stdio: ["ignore", "pipe", "pipe"] });
  const ops = process.env.OPS_HOME!, draft = path.join(ops, "drafts", "SHOP-1", "northstar.json"), star = path.join(ops, "roadmaps", "SHOP-1.northstar.json");
  const r = JSON.parse(run("draft", "SHOP-1", "--repo", REPO, "--sha", SHA, "--dept", "legal"));
  assert.equal(r.ok, true);
  assert.equal(r.file, draft);
  assert.equal(r.parts.length, 11);
  const onDisk = JSON.parse(fs.readFileSync(draft, "utf8"));
  assert.equal(onDisk.dept, "legal");
  assert.deepEqual(onDisk.design, JSON.parse(JSON.stringify(d.design)));
  assert.equal(fs.existsSync(star), false);
  assert.throws(() => run("draft", "SHOP-1", "--repo", REPO, "--sha", SHA), /already there/);
  run("draft", "SHOP-1", "--repo", REPO, "--sha", SHA, "--dept", "legal", "--force");
  const p = JSON.parse(run("propose", "SHOP-1", "--dry"));
  assert.deepEqual([p.ok, p.dry, p.version, p.parts, p.links, p.outside], [true, true, 1, 11, 17, 5]);
  assert.equal(fs.existsSync(star), false);
  assert.equal(git("status", "--porcelain"), STATUS);
});

test("a draft never writes the import cache", () => {
  fs.rmSync(importsCacheDir(), { recursive: true, force: true });
  readDraft(REPO, { epic: "SHOP-1", ref: SHA });
  assert.equal(fs.existsSync(importsCacheDir()), false);
});

test("container links (gh#392): a web client to the routes another container serves, imports across code roots, and each container to the outside things it uses; the draft passes propose", () => {
  const R = path.join(HOME, "two"), g = (...a: string[]) => execFileSync("git", ["-C", R, ...a], { encoding: "utf8" }).trim(), N = "example.com/two/api";
  const files: Record<string, string> = {
    "api/go.mod": `module ${N}\n\ngo 1.22\n\nrequire github.com/jackc/pgx/v5 v5.0.0\n`,
    "api/cmd/api/main.go": `package main\n\nimport "${N}/internal/http"\n\nfunc main() { http.Serve() }\n`,
    "api/internal/http/routes.go": `package http\n\nimport (\n\t"net/http"\n\t"${N}/internal/store"\n)\n\nfunc Serve() {\n\tmux := http.NewServeMux()\n\tmux.Handle("GET /api/orders/{id}", nil)\n\tstore.Open()\n}\n`,
    "api/internal/gen/cart.connect.go": `package gen\n\nconst CartServiceAddProcedure = "/shop.v1.CartService/Add"\n`,
    "api/internal/store/store.go": `package store\n\nimport "github.com/jackc/pgx/v5"\n\nvar _ = pgx.Connect\n\nfunc Open() {}\n`,
    "web/package.json": JSON.stringify({ name: "web", dependencies: { react: "19" } }),
    "web/src/pages/Home.tsx": `import { order } from "../api/client";\nexport const Home = () => order("1");\n`,
    "web/src/api/client.ts": `const CART = '/shop.v1.CartService';\nexport const order = (id: string) => fetch(\`/api/orders/\${id}\`);\nexport const add = () => fetch(\`\${CART}/Add\`, { method: "POST" });\n`,
    "web/src/lib/money.ts": "export const cents = (n: number) => n * 100;\n",
    "admin/package.json": JSON.stringify({ name: "admin", dependencies: { react: "19" } }),
    "admin/src/pages/Refunds.tsx": `import { cents } from "../../../web/src/lib/money";\nexport const Refunds = () => fetch("/api/orders/" + cents(1));\n`,
  };
  for (const [f, s] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(R, f)), { recursive: true }); fs.writeFileSync(path.join(R, f), s); }
  g("init", "-q"); g("add", "-A"); g("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "seed");
  const x = readDraft(R, { epic: "TWO-1", dept: "legal", at: "2026-11-30T00:00:00.000Z" });
  assert.deepEqual(x.containers.map((c) => c.id), ["admin", "api-app", "web"]);
  assert.deepEqual(x.container_links.map((l) => [l.from, l.to, l.label, l.via]), [
    ["admin", "api-app", "calls", ["admin/src/pages/Refunds.tsx"]],
    ["web", "api-app", "calls", ["web/src/api/client.ts"]],
    ["admin", "web", "imports", ["admin/src/pages/Refunds.tsx"]],
    ["api-app", "postgres", "reads/writes Postgres", ["api/internal/store/store.go"]],
  ]);
  assert.match(x.container_links[1].why, /its client calls api-app's routes: \/api\/orders, \/shop\.v1\.CartService/);
  assert.deepEqual(checkNorthStar(JSON.parse(JSON.stringify(x))).filter((f) => f.level === "error"), [], "every part link across containers has its container link");
  // Without them, propose would refuse the crossings.
  assert.deepEqual(checkNorthStar({ ...JSON.parse(JSON.stringify(x)), container_links: [] }).filter((f) => f.level === "error").map((f) => f.text), ["the link pages → lib runs from admin to web, and no container link does"]);
});
