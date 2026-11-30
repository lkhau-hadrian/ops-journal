// ops coderabbit: a repo's recurring CodeRabbit findings as a checklist (gh#398).
import fs from "node:fs";
import path from "node:path";
import { type Args, str, out, die } from "../shared.ts";
import { repoSlug } from "../../lib/loop-git.ts";

/** owner/name as given, or the GitHub repo a checkout pushes to. */
const repoOf = (x: string | undefined): string => {
  if (!x) return die("usage: ops coderabbit learn|show <owner/name or checkout>");
  if (fs.existsSync(x)) return repoSlug(path.resolve(x)) || die(`can't tell which GitHub repo ${x} pushes to`);
  return /^[\w.-]+\/[\w.-]+$/.test(x) ? x : die(`"${x}" is neither owner/name nor a checkout`);
};

export const cmds = {
  // ops coderabbit learn <repo> [--limit 200] [--json]: CodeRabbit's findings on the newest merged PRs, grouped into
  // rules, written to ~/.ops/coderabbit/<slug>.md and .json. gh GETs only. ops coderabbit show <repo>: the checklist.
  coderabbit(a) {
    const [sub, x] = a._;
    return import("../../lib/coderabbit.ts").then(async (cr) => {
      const repo = repoOf(x);
      if (sub === "show") { const l = cr.readChecklist(repo); return l ? (a.json === true ? out(l) : console.log(cr.render(l))) : die(`no checklist for ${repo} yet: ops coderabbit learn ${repo}`); }
      if (sub !== "learn") return die("usage: ops coderabbit learn|show <owner/name or checkout>");
      const limit = str(a.limit) ? Number(str(a.limit)) : undefined;
      if (limit !== undefined && !(limit > 0)) return die("--limit is a number of merged PRs, e.g. 200");
      let l: Awaited<ReturnType<typeof cr.learn>>;
      try { l = await cr.learn(repo, cr.ghGet, { limit }); } catch (e) { return die((e as Error).message); }
      if (a.json === true) return out({ ...l, reviewed: undefined });
      console.log(cr.render(l));
      console.log(`written: ${path.join(cr.DIR, `${cr.slugFile(repo)}.md`)}`);
    });
  },
} satisfies Record<string, (a: Args) => void>;
