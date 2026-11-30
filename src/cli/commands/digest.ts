// ops digest: the weekly digest.
import path from "node:path";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { OPS_HOME, logEvent, now } from "../../lib/store.ts";
import { type Args, str, out, die } from "../shared.ts";

export const cmds = {
  digest(a) {
    const sub = a._.shift();
    if (sub === "week") {
      const content = str(a.content);
      return import("../../lib/digest.ts").then(async (d) => {
        const { askClaudeAsync } = await import("../../lib/claude.ts");
        const r = await d.digestWeek({
          week: str(a.week), force: a.force === true, doc: a["no-doc"] !== true,
          content: content ? (fs.existsSync(content) ? JSON.parse(fs.readFileSync(content, "utf8")) : die(`no file ${content}`)) : undefined,
          ask: (p) => askClaudeAsync(p, 240000),
        });
        console.error(`teams size: ${r.size} of ${r.limit} | room: ${r.room}`);
        out({ ok: true, ...r, note: "not posted: ops digest post --to entapps on Lannon's go" });
      }).catch((e) => die((e as Error).message));
    }
    if (sub === "post") {
      const to = str(a.to) ?? die("usage: ops digest post --to entapps|test [--week <thu>] --go \"<Lannon's words>\"");
      if (!/^[a-z0-9-]+$/.test(to)) die(`no channel "${to}"`);
      const go = str(a.go)?.trim() || die('posting is Lannon\'s go: pass --go "<what he said>". Nothing was sent.');
      return import("../../lib/digest.ts").then((d) => {
        const w = d.weekOf(str(a.week)), dir = d.digestsRoot();
        const post = path.join(dir, `post-${w.key}.json`), hook = path.join(dir, `webhook-${to}.url`);
        if (!fs.existsSync(post)) die(`no card for ${w.label}: run ops digest week first. Nothing was sent.`);
        if (!fs.existsSync(hook)) die(`no webhook for "${to}". Nothing was sent.`);
        // The webhook goes to curl through a config file, never argv or output, so it shows in no log or `ps`.
        const cfg = path.join(OPS_HOME, `.curl-${process.pid}`);
        fs.writeFileSync(cfg, `url = "${fs.readFileSync(hook, "utf8").trim()}"\n`, { mode: 0o600 });
        let code = 0;
        try {
          const raw = execFileSync("curl", ["-sS", "-m", "60", "-K", cfg, "-o", "/dev/null", "-w", "%{http_code}", "-X", "POST", "-H", "Content-Type: application/json", "--data-binary", `@${post}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
          code = Number(raw.trim());
        } catch { code = 0; } finally { try { fs.unlinkSync(cfg); } catch { /* gone */ } }
        if (code < 200 || code >= 300) die(`Teams didn't take it (${code || "no answer"}). Check the channel before trying again.`);
        logEvent({ ts: now(), type: "session.message", data: { digest: { week: w.key, to }, by: "lannon", go } });
        out({ ok: true, posted: w.label, to, status: code });
      }).catch((e) => die((e as Error).message));
    }
    die("usage: ops digest week [--week <thu>] [--content <file>] [--force] [--no-doc] | ops digest post --to entapps|test --go \"…\"");
  },
} satisfies Record<string, (a: Args) => void>;
