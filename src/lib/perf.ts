// The latency budget (gh#390): each budgeted path's warm median against its limit in docs/latency-budget.json,
// and against a base when there is one. Measures a running app on a port and the tree's own `ops`; starting the
// app is perf-app.ts's. Server only.
import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";

export const BUDGET_FILE = "docs/latency-budget.json";
export type Kind = "get" | "page" | "cli";
/** revalidate (gh#395): a get whose samples send back the ETag its warm-up got, and must be answered 304. */
export type BudgetPath = { id: string; kind: Kind; path?: string; argv?: string[]; ms: number; revalidate?: boolean };
export type Budget = { samples: number; apart_ms: number; slower: number; slower_min_ms: number; keys: Record<string, string>; paths: BudgetPath[] };
/** One app to measure: its port, the tree whose `ops` the cli paths run, and the env they run in. */
export type Target = { port: number; tree: string; env: NodeJS.ProcessEnv };
/** One path at one target: the median of its samples, or why it couldn't be read. */
export type Result = { id: string; ms: number | null; samples: number[]; why?: string };
export type Flag = "pass" | "over" | "slower" | "failed";
export type Row = { id: string; budget: number; ms: number | null; why?: string; base?: number | null; baseWhy?: string; pct?: number; flag: Flag };

/** The budget file's text, checked: a bad one says which field. */
export function parseBudget(raw: string): Budget {
  const b = JSON.parse(raw) as Partial<Budget>;
  const num = (k: keyof Budget, min: number) => { const v = b[k]; if (typeof v !== "number" || !(v >= min)) throw new Error(`${BUDGET_FILE}: ${k} must be a number ≥ ${min}`); return v; };
  if (!Array.isArray(b.paths) || !b.paths.length) throw new Error(`${BUDGET_FILE}: no paths`);
  for (const p of b.paths) {
    if (!p.id || !["get", "page", "cli"].includes(p.kind) || !(p.ms > 0)) throw new Error(`${BUDGET_FILE}: ${p.id ?? "a path"} needs an id, a kind (get, page or cli) and ms`);
    if (p.kind === "cli" ? !p.argv?.length : !p.path?.startsWith("/")) throw new Error(`${BUDGET_FILE}: ${p.id} needs ${p.kind === "cli" ? "argv" : "a path from /"}`);
  }
  return { samples: num("samples", 1), apart_ms: num("apart_ms", 0), slower: num("slower", 0), slower_min_ms: num("slower_min_ms", 0), keys: b.keys ?? {}, paths: b.paths };
}

/** A path with its <KEY>s filled: encoded in a URL, as they are in argv. */
export function fill(p: BudgetPath, keys: Record<string, string>): BudgetPath {
  const sub = (s: string, enc: boolean) => s.replace(/<([A-Z]+)>/g, (m, k: string) => (k in keys ? (enc ? encodeURIComponent(keys[k]) : keys[k]) : m));
  return { ...p, ...(p.path ? { path: sub(p.path, true) } : {}), ...(p.argv ? { argv: p.argv.map((a) => sub(a, false)) } : {}) };
}

export const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
type Hit = { ms: number; ok: boolean; why?: string; code?: number; etag?: string };

/** One request: to the last byte for a get, to the first (the response's head) for a page. `etag` goes as If-None-Match. */
function hit(port: number, p: string, kind: Kind, timeout: number, etag?: string): Promise<Hit> {
  return new Promise((done) => {
    const t = performance.now();
    const r = http.get({ host: "127.0.0.1", port, path: p, headers: { host: `localhost:${port}`, ...(etag ? { "if-none-match": etag } : {}) }, agent: false, timeout }, (res) => {
      const first = performance.now() - t, code = res.statusCode ?? 0, tag = typeof res.headers.etag === "string" ? res.headers.etag : undefined;
      res.resume();
      res.on("end", () => done({ ms: Math.round(kind === "page" ? first : performance.now() - t), ok: code >= 200 && code < 400, code, ...(tag ? { etag: tag } : {}), ...(code >= 200 && code < 400 ? {} : { why: `HTTP ${code}` }) }));
      res.on("error", (e) => done({ ms: 0, ok: false, why: e.message }));
    });
    r.on("timeout", () => r.destroy(new Error(`no answer in ${timeout / 1000}s`)));
    r.on("error", (e) => done({ ms: 0, ok: false, why: e.message }));
  });
}

/** One `ops` run from the tree, wall clock to its exit. */
function run(t: Target, argv: string[], timeout: number): Promise<Hit> {
  return new Promise((done) => {
    const s = performance.now();
    const c = spawn(process.execPath, ["--no-warnings", path.join(t.tree, "src", "cli", "ops.ts"), ...argv], { cwd: t.tree, env: t.env, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    c.stderr.on("data", (d: Buffer) => { err = (err + d.toString()).slice(-400); });
    const kill = setTimeout(() => c.kill("SIGKILL"), timeout);
    c.on("close", (code) => { clearTimeout(kill); const ms = Math.round(performance.now() - s); done(code === 0 ? { ms, ok: true } : { ms, ok: false, why: code === null ? `no exit in ${timeout / 1000}s` : `exit ${code}: ${err.trim().split("\n").at(-1) ?? ""}` }); });
  });
}

/** Every path at every target: one warm-up each, then the samples taken in turn across the targets, so a slow
 *  minute on the machine lands on both; the order turns each round, so neither always goes first. A get waits
 *  `apart_ms` after its last answer at that target. A revalidate path sends back the last ETag it got: an answer
 *  that changed since (a 200) is taken again once under its new ETag, and a sample that still isn't a 304 fails. */
export async function measure(targets: Target[], b: Budget, o: { onPath?: (id: string) => void } = {}): Promise<Result[][]> {
  const out: Result[][] = targets.map(() => []);
  for (const raw of b.paths) {
    const p = fill(raw, b.keys), timeout = Math.max(30_000, p.ms * 10);
    o.onPath?.(p.id);
    const tags: (string | undefined)[] = targets.map(() => undefined);
    const once = (t: Target, i: number) => (p.kind === "cli" ? run(t, p.argv!, timeout) : hit(t.port, p.path!, p.kind, timeout, tags[i]));
    const last = targets.map(() => 0), got: Hit[][] = targets.map(() => []);
    const take = async (i: number, warm = false) => {
      if (p.kind === "get") await wait(last[i] + b.apart_ms - Date.now());
      let h = await once(targets[i], i);
      last[i] = Date.now();
      if (!p.revalidate || !h.ok) return h;
      if (!warm && h.code !== 304) { tags[i] = h.etag; h = await once(targets[i], i); last[i] = Date.now(); }
      tags[i] = h.etag ?? tags[i];
      return warm ? (h.etag ? h : { ...h, ok: false, why: "no ETag to send back" }) : h.code === 304 ? h : { ...h, ok: false, why: `answered ${h.code}, not 304` };
    };
    const warm = await Promise.all(targets.map((_, i) => take(i, true)));
    for (let n = 0; n < b.samples; n++) for (const i of n % 2 ? [...targets.keys()].reverse() : targets.keys()) if (warm[i].ok && got[i].every((h) => h.ok)) got[i].push(await take(i));
    targets.forEach((_, i) => {
      const bad = [warm[i], ...got[i]].find((h) => !h.ok), ms = got[i].map((h) => h.ms);
      out[i].push(bad ? { id: p.id, ms: null, samples: ms, why: bad.why } : { id: p.id, ms: median(ms), samples: ms });
    });
  }
  return out;
}

/** Each path's verdict: failed, over its limit, else slower than base by more than the budget allows, else pass. */
export function rows(b: Budget, head: Result[], base?: Result[]): Row[] {
  return b.paths.map((p) => {
    const h = head.find((r) => r.id === p.id), was = base?.find((r) => r.id === p.id);
    const r: Row = { id: p.id, budget: p.ms, ms: h?.ms ?? null, flag: "pass", ...(h?.why || !h ? { why: h?.why ?? "not measured" } : {}) };
    if (base) Object.assign(r, { base: was?.ms ?? null }, was?.ms == null ? { baseWhy: was?.why ?? "not measured" } : {});
    if (r.ms === null) r.flag = "failed";
    else if (r.ms > p.ms) r.flag = "over";
    if (r.ms !== null && r.base) {
      r.pct = Math.round(((r.ms - r.base) / r.base) * 100);
      if (r.flag === "pass" && r.ms > r.base * (1 + b.slower) && r.ms - r.base > b.slower_min_ms) r.flag = "slower";
    }
    return r;
  });
}

const FLAG: Record<Flag, string> = { pass: "pass", over: "OVER", slower: "SLOWER", failed: "FAILED" };
const pct = (n?: number) => (n === undefined ? "" : `${n > 0 ? "+" : ""}${n}%`);

/** The table `ops perf` prints: path, median, base and change when there's a base, budget, verdict. */
export function table(rs: Row[]): string {
  const withBase = rs.some((r) => "base" in r);
  const head = ["path", "median", ...(withBase ? ["base", "change"] : []), "budget", ""];
  const body = rs.map((r) => [r.id, r.ms === null ? "—" : `${r.ms} ms`, ...(withBase ? [r.base == null ? "—" : `${r.base} ms`, pct(r.pct)] : []), `${r.budget} ms`, FLAG[r.flag] + (r.why ? `  ${r.why}` : r.baseWhy ? `  base: ${r.baseWhy}` : "")]);
  const w = head.map((_, i) => Math.max(...[head, ...body].map((l) => l[i].length)));
  const line = (l: string[]) => l.map((c, i) => (i === 0 ? c.padEnd(w[i]) : i === l.length - 1 ? c : c.padStart(w[i]))).join("  ").trimEnd();
  return [line(head), ...body.map(line)].join("\n");
}

/** A load average past twice the cores: the machine was busy and a flag may be its noise, not the change. */
export const busy = (l?: { avg: number; cores: number }) => (l && l.avg > 2 * l.cores ? `machine busy: load ${l.avg} on ${l.cores} cores, so a flag may be noise` : null);

/** `ops pr gate`'s Speed line: how many paths are flagged, then each path's median at head against base. A head
 *  with no budget of its own was measured by the checkout's, and a busy machine is named; the line says both. */
export function speedLines(rs: Row[], samples: number, from: "head" | "checkout" = "head", load?: { avg: number; cores: number }): string[] {
  const bad = rs.filter((r) => r.flag !== "pass").length, noisy = busy(load);
  return [
    `- Speed: ${bad ? `${bad} of ${rs.length} paths flagged` : `all ${rs.length} paths within budget`} (warm median of ${samples}, head against base${from === "checkout" ? "; head has no budget, so the checkout's" : ""}${noisy ? `; ${noisy}` : ""})`,
    ...rs.map((r) => `  - \`${r.id}\` ${r.ms === null ? `didn't answer (${r.why})` : `${r.ms} ms`} against ${r.base == null ? `— (${r.baseWhy ?? "not measured"})` : `${r.base} ms${r.pct === undefined ? "" : ` (${pct(r.pct)})`}`}, budget ${r.budget} ms${r.flag === "pass" ? "" : ` · **${r.flag === "over" ? "over budget" : r.flag === "slower" ? "slower than base" : "failed"}**`}`),
  ];
}
