// ops blueprint: the master blueprint.
import { type Args, arr, str, out, die, leadHome } from "../shared.ts";

export const cmds = {
  blueprint(a) {
    // The master blueprint (gh#261): check it against the code, fold a change in, show what changed.
    return import("../../lib/blueprint-cli.ts").then((b) => {
      try { out(b.run(a._.shift(), { repo: str(a.repo), by: arr(a.by), what: str(a.what), prs: arr(a.pr).map(Number), assign: arr(a.assign), change: arr(a.change), offline: a.offline === true, dry: a.dry === true, since: str(a.since) }, leadHome())); }
      catch (e) { if (e instanceof b.Refused) die(e.message); throw e; }
    });
  },
} satisfies Record<string, (a: Args) => void>;
