// ops app: Mission Control's app as a production build.
import path from "node:path";
import { APP_PATHS, aheadOf, appRepo, buildRelease, listReleases, readState, readUpdate, updateApp } from "../../lib/app-release.ts";
import { type Args, str, out, die } from "../shared.ts";

export const cmds = {
  // Mission Control's app as a production build (gh#189): the page on :3010 changes only when he updates.
  //   ops app update      build what main holds beside the running version, then swap it in
  //   ops app status      which version serves, and how far main is ahead of it
  //   ops app build       build a version without swapping (the first start then serves it at once)
  app(a) {
    const sub = a._.shift() ?? "status";
    const repo = appRepo(path.join(import.meta.dirname, "../../.."));
    if (sub === "status") {
      const s = readState(), cur = s?.current ?? null;
      return out({ serving: cur, main_ahead: cur ? aheadOf(repo, cur.sha)?.ahead ?? null : null, counts: APP_PATHS, last_update: readUpdate(), built: listReleases(repo).map((r) => r.id) });
    }
    if (sub === "build") {
      void buildRelease(repo, { onLine: a.quiet === true ? undefined : (l) => process.stderr.write(l) }).then((b) => {
        if (!b.ok) { console.error(`\nops: the build failed.\n${b.why}${b.log ? `\nfull log: ${b.log}` : ""}`); process.exitCode = 1; return; }
        out({ ok: true, built: b.id, built_in_s: Math.round(b.ms / 1000), note: "not serving yet: the app's next start serves it, or `ops app update` builds again and swaps" });
      });
      return;
    }
    if (sub !== "update") die("usage: ops app update|status|build");
    // Only Lannon's word updates the app (gh#211): a seat carries his words; the header's POST runs as him.
    const seat = process.env.OPS_SEAT || process.env.OPS_ROLE || process.env.OPS_WORKER, because = str(a.because)?.trim();
    if (seat && !because) die('only on Lannon\'s word: pass --because "<his words>". The app updates when he asks, never after a merge (restart the heartbeat instead)');
    const quiet = a.quiet === true;
    console.error(`ops: building Mission Control from ${repo} beside the running version…`);
    void updateApp(repo, { from: because ? `${seat ?? "you"}, on Lannon's word: "${because}"` : str(a.from) ?? "ops app update", onLine: quiet ? undefined : (l) => process.stderr.write(l) }).then((r) => {
      if (!r.ok) { console.error(`\nops: not updated, the running version keeps serving.\n${r.why}${r.log ? `\nfull log: ${r.log}` : ""}`); process.exitCode = 1; return; }
      out({ ok: true, serving: r.id, sha: r.sha, built_in_s: Math.round(r.ms / 1000), ...(r.dirty.length ? { note: `built with uncommitted changes in: ${r.dirty.join(", ")}` } : {}) });
    });
  },
} satisfies Record<string, (a: Args) => void>;
