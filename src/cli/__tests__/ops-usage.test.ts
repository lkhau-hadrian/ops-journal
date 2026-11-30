// `ops usage --days 7` through the real `ops` (gh#402): the counted days of the last week summed per v2 route, a day
// older than the window left out, browser and tool hits apart; --json says which days it read; an empty home says so.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { dayOf } from "../../lib/usage.ts";

const OPS = path.join(import.meta.dirname, "..", "ops.ts");
const run = (home: string, ...args: string[]) => execFileSync("node", ["--no-warnings", OPS, ...args], { encoding: "utf8", env: { ...process.env, OPS_HOME: home }, stdio: ["ignore", "pipe", "pipe"] });
const back = (n: number) => { const d = new Date(); return dayOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() - n)); };

test("ops usage --days 7 prints each route's counts over the week", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ops-usage-")), dir = path.join(home, "usage");
  fs.mkdirSync(dir);
  const put = (n: number, hits: object[]) => fs.writeFileSync(path.join(dir, `${back(n)}.ndjson`), hits.map((h) => JSON.stringify(h)).join("\n") + "\n");
  const b = (p: string, k?: string) => ({ t: `${back(0)}T10:00:00.000Z`, m: "GET", p, a: "browser", ...(k ? { k } : {}) });
  put(0, [b("/flow"), b("/flow", "rsc"), b("/t/legal/ENTAPPS-320"), { ...b("/api/pm/legal/board"), a: "tool" }]);
  put(6, [b("/prs"), b("/t/finance/ENTAPPS-9")]);
  put(8, [b("/lab"), b("/lab")]);
  const txt = run(home, "usage", "--days", "7");
  assert.match(txt, /^6 hits over 2 counted day\(s\) of the last 7/);
  const line = (route: string) => txt.split("\n").find((l) => l.startsWith(route + " "))?.trim().split(/\s{2,}/);
  assert.deepEqual(line("/t/[dept]/[key]")?.slice(0, 5), ["/t/[dept]/[key]", "2", "0", "0", "0"]);
  assert.deepEqual(line("/flow")?.slice(0, 5), ["/flow", "2", "0", "1", "0"]);
  assert.deepEqual(line("/api/pm/[...path]")?.slice(0, 5), ["/api/pm/[...path]", "0", "1", "0", "0"]);
  assert.equal(line("/lab"), undefined);
  const j = JSON.parse(run(home, "usage", "--days", "7", "--json"));
  assert.deepEqual(j.counted, [back(6), back(0)]);
  assert.equal(j.hits, 6);
  assert.match(run(fs.mkdtempSync(path.join(os.tmpdir(), "ops-usage-none-")), "usage", "--days", "7"), /no hits in the last 7 day\(s\)/);
});
