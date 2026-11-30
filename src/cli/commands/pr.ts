// ops pr|imports|labels: a PR's gate, the import graph, review labels.
import path from "node:path";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { findProject } from "../../lib/store.ts";
import { autoMergeOn, createArgs, setAutoMerge, settings as labelSettings } from "../../lib/review-labels.ts";
import { type Args, str, out, die, sh } from "../shared.ts";

export const cmds = {
  // ops labels — review by label (#79): Lannon's changes-requested / approved on a PR.
  //   ops labels                          which repos have auto-merge on (off unless he turns it on)
  //   ops labels create <owner/repo> [--dry]   put the two labels on a repo (a write to GitHub: ask Lannon first)
  //   ops labels automerge <owner/repo> on|off   Lannon's switch: squash-merge on his approved label, that repo only
  labels(a) {
    const what = a._[0], slug = a._[1];
    if (!what) return out({ ok: true, automerge: labelSettings().automerge, note: "Auto-merge is off on every repo not listed." });
    if (!slug || !/^[\w.-]+\/[\w.-]+$/.test(slug)) die(`usage: ops labels ${what === "automerge" ? "automerge <owner/repo> on|off" : "create <owner/repo> [--dry]"}`);
    if (what === "create") {
      const calls = createArgs(slug);
      if (a.dry === true) return out({ ok: true, dry: true, would: calls.map((c) => `gh ${c.map((x) => (/\s/.test(x) ? sh(x) : x)).join(" ")}`) });
      const made = calls.map((c) => { try { execFileSync("gh", c, { stdio: ["ignore", "pipe", "pipe"], timeout: 30_000 }); return { label: c[2], made: true }; } catch (e) { return { label: c[2], made: false, why: String((e as { stderr?: Buffer }).stderr ?? e).trim().slice(-200) }; } });
      return out({ ok: made.every((m) => m.made), repo: slug, labels: made });
    }
    if (what === "automerge") {
      const on = a._[2] === "on" ? true : a._[2] === "off" ? false : die(`usage: ops labels automerge ${slug} on|off`);
      // Lannon's switch alone: no agent session (a loop seat, a worker, a task lead or any lead) may turn it on.
      if (on && (process.env.OPS_SEAT || process.env.OPS_WORKER || process.env.OPS_ROLE)) die("auto-merge is Lannon's switch: run this in your own terminal, not from an agent's session");
      setAutoMerge(slug, on);
      return out({ ok: true, repo: slug, automerge: autoMergeOn(slug), note: on ? "On his approved label at the PR's head, with checks green and no open review threads, the heartbeat squash-merges. Only this repo." : "Off: Lannon merges every PR on this repo himself." });
    }
    die("usage: ops labels [create <owner/repo> [--dry] | automerge <owner/repo> on|off]");
  },
  // ops digest week [--week <thu YYYY-MM-DD>] [--content <file>] [--force] [--no-doc]
  //   The ENTAPPS Weekly Cadence Update card from the running docs and Jira: card, post payload and
  //   preview into ~/.ops/digests/teams/, the draft into Mission Control's doc. Never posts.
  // ops digest post --to entapps|test [--week <thu>] --go "<Lannon's words>"
  //   Posts that week's payload to the channel's webhook. Only on Lannon's go; the webhook is never printed.
  // ops imports <repo|project> [--sha <ref>] [--top <n>] [--json] (gh#363): the import graph at a commit,
  // TypeScript and Go, read from git's objects (never the work tree) and cached per sha.
  imports(a) {
    const ref = a._[0] ?? die("usage: ops imports <repo|project> [--sha <ref>] [--top <n>] [--json]");
    const repo = fs.existsSync(ref) ? path.resolve(ref) : findProject(ref)?.repo ?? die(`${ref} isn't a folder or a project with a repo`);
    return import("../../lib/imports.ts").then((m) => {
      const t = Date.now();
      let g: ReturnType<typeof m.importGraph>;
      try { g = m.importGraph(repo, str(a.sha) ?? "HEAD"); } catch (e) { return die(`can't read ${repo} at ${str(a.sha) ?? "HEAD"}: ${((e as { stderr?: string }).stderr || (e as Error).message).trim()}`); }
      const ms = Date.now() - t, cross = m.crossFolder(g.edges), top = Number(str(a.top) ?? 15);
      if (a.json === true) return out({ repo, ...g, ms, cross: cross.slice(0, top) });
      const go = g.files.filter((f) => f.endsWith(".go")).length, nCross = cross.reduce((s, c) => s + c.n, 0);
      console.log(`${repo} at ${g.sha.slice(0, 12)}: ${g.files.length} files (${g.files.length - go} TypeScript/JS, ${go} Go), ${g.edges.length} edges, ${nCross} across folders; ${g.cached ? "cached" : "read"} in ${ms} ms`);
      if (cross.length) console.log(`top ${Math.min(top, cross.length)} of ${cross.length} cross-folder edges:\n${cross.slice(0, top).map((c) => `${String(c.n).padStart(6)}  ${c.from} → ${c.to}`).join("\n")}`);
    });
  },
  pr(a) {
    // ops pr gate <n> [--repo .] [--post] [--json] [--no-speed] (gh#364): the PR's net-value block; only --post writes it to the PR body.
    // Its Speed line (gh#390) builds the app at head and base and measures the latency budget; --no-speed leaves it out.
    if (a._.shift() !== "gate") die("usage: ops pr gate <n> [--repo <checkout>] [--post] [--json] [--no-speed]");
    return import("../../lib/pr-gate-cli.ts").then(async (g) => {
      try {
        const r = await g.gate(Number(a._[0]), { repo: path.resolve(str(a.repo) ?? "."), post: a.post === true, json: a.json === true, speed: a["no-speed"] !== true, log: a.json === true ? undefined : (s) => console.error(`ops pr gate: speed: ${s}`) });
        if (a.json === true) out(r.json); else console.log(r.text);
      } catch (e) { if (e instanceof g.Refused) die(e.message); throw e; }
    });
  },
} satisfies Record<string, (a: Args) => void>;
