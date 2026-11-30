// ops audit and ops usage: the trim audit and the hit counter behind it (gh#402).
import fs from "node:fs";
import path from "node:path";
import { type Args, str, out, die } from "../shared.ts";

const REPO = path.join(import.meta.dirname, "..", "..", "..");

/** The v2 app's page and API patterns, from its files as they are. */
function v2Patterns(repo: string): string[] {
  const dir = path.join(repo, "v2", "src", "app"), outp: string[] = [];
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/^(page\.tsx?|route\.ts)$/.test(e.name)) outp.push(`/${path.relative(dir, d).split(path.sep).filter((s) => s && !/^\(.+\)$/.test(s)).join("/")}`); } };
  try { walk(dir); } catch { /* no v2 here */ }
  return outp;
}

export const cmds = {
  // ops audit [--seconds 30] [--at-once 12] [--no-measure] [--json] (gh#402): every page, tab, panel, API route, poll and
  // heartbeat job, read from the code at HEAD and measured on production builds of v1 and v2 (ops perf's server, scratch
  // ~/.ops, never :3010), weighed and marked; writes docs/trim-audit.json and docs/trim-audit.html. Nothing is cut.
  audit(a) {
    const seconds = Number(str(a.seconds) ?? 30), atOnce = Number(str(a["at-once"]) ?? 12);
    if (!(seconds >= 5) || !(atOnce >= 1)) return die("usage: ops audit [--seconds <n ≥ 5>] [--at-once <n ≥ 1>] [--no-measure] [--json]");
    return import("../../lib/audit-cli.ts").then(async (m) => {
      const r = await m.audit({ repo: REPO, seconds, atOnce, measure: a["no-measure"] !== true, log: a.json === true ? undefined : (s) => console.error(`ops audit: ${s}`) })
        .catch((e: Error) => die(`ops audit: ${e.message}`));
      if (a.json === true) return out({ meta: r.meta, rows: r.rows.length });
      const by = (k: string) => r.rows.filter((x) => x.mark === k).length;
      console.log(`${r.rows.length} rows: ${by("core")} core, ${by("lighter")} lighter, ${by("cut")} cut · ${r.meta.usageDays} day(s) of hits · ${Math.round(r.meta.ms / 1000)}s`);
      for (const x of r.rows.slice(0, 10)) console.log(`  ${String(x.weight.total).padStart(6)}  ${x.mark.padEnd(7)}  ${x.id}  ${x.why}`);
      console.log(`wrote ${m.AUDIT_HTML} and ${m.AUDIT_JSON}`);
    });
  },
  // ops usage [--days 7] [--tools] [--json] (gh#402): the v2 app's hit counter, ~/.ops/usage/YYYY-MM-DD.ndjson, as counts
  // per route over the last N days: browser hits, tool hits (curl, the heartbeat, headless tests), and how many of them
  // were a client navigation's read or a prefetch. --tools sorts by tool hits.
  usage(a) {
    const days = Number(str(a.days) ?? 7);
    if (!(days >= 1)) return die("usage: ops usage [--days <n ≥ 1>] [--tools] [--json]");
    return import("../../lib/usage.ts").then((u) => {
      const { hits, days: seen } = u.readHits(days);
      const rows = u.summarise(hits, v2Patterns(REPO));
      if (a.tools === true) rows.sort((x, y) => y.tool - x.tool || y.browser - x.browser);
      if (a.json === true) return out({ dir: u.usageDir(), days, counted: seen, hits: hits.length, rows });
      if (!hits.length) return console.log(`no hits in the last ${days} day(s) in ${u.usageDir()}${seen.length ? "" : " (no day files yet: the v2 app counts once it runs a build with the counter)"}`);
      const head = ["route", "browser", "tool", "rsc", "prefetch", "last"];
      const body = rows.map((r) => [r.route, String(r.browser), String(r.tool), String(r.rsc), String(r.prefetch), r.last.slice(0, 16).replace("T", " ")]);
      const w = head.map((_, i) => Math.max(...[head, ...body].map((l) => l[i].length)));
      const line = (l: string[]) => l.map((c, i) => (i === 0 || i === 5 ? c.padEnd(w[i]) : c.padStart(w[i]))).join("  ").trimEnd();
      console.log(`${hits.length} hits over ${seen.length} counted day(s) of the last ${days} (${seen[0]} to ${seen.at(-1)}), ${u.usageDir()}`);
      console.log([line(head), ...body.map(line)].join("\n"));
    });
  },
} satisfies Record<string, (a: Args) => void>;
