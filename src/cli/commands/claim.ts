// ops claim: what each task lead on an epic holds (gh#400 FLOOR-8), ~/.ops/claims/<EPIC>.json (claims.ts).
import fs from "node:fs";
import { now } from "../../lib/store.ts";
import { CLAIM_KINDS, ClaimRefused, claim, claimLine, claimNext, held, nextFree, readClaims, release, type ClaimKind } from "../../lib/claims.ts";
import { type Args, str, out, die, JIRA_KEY, currentSessionRole, epicOf, findRow, subtasksOfKey } from "../shared.ts";

const USAGE = "usage: ops claim <EPIC> <migration|part|file> <value> --key <KEY> [--ref #<PR>] | ops claim next <EPIC> migration [--key <KEY>] [--dir <migrations folder>] | ops claim list <EPIC> [--json] | ops claim release <EPIC> --key <KEY> [--kind <kind> --value <value>]";
const epicArg = (x: string | undefined) => { const e = (x ?? die(USAGE)).toUpperCase(); if (!JIRA_KEY.test(e)) die(`${e} isn't a Jira epic key`); return e; };
/** The ticket a claim is for: --key, which a task lead may only give as its own ticket (or one of its sub-tasks) and which must sit in the epic when the board knows it. */
function keyFor(a: Args, epic: string): string {
  const key = (str(a.key) ?? die(`whose claim? pass --key <KEY>: ${USAGE}`)).toUpperCase();
  if (!JIRA_KEY.test(key)) die(`${key} isn't a Jira key`);
  const own = process.env.OPS_LAUNCH_JIRA?.toUpperCase();
  if (currentSessionRole() === "manager" && own && key !== own && subtasksOfKey(own)?.some((s) => s.key === key) === false) die(`you're ${own}'s task lead: claim under ${own} or one of its sub-tasks`);
  const in_ = epicOf(key);
  if (in_ && in_ !== epic) die(`${key} is in ${in_}, not ${epic}: claim on its own project`);
  if (!in_ && findRow((r) => r.key === key) !== null) die(`${key} is in no project: claims are per epic`);
  return key;
}
/** Migration numbers already in a folder (a repo's migrations), so `next` never hands one out that main has. */
const taken = (dir: string | undefined) => (dir ? (fs.existsSync(dir) ? fs.readdirSync(dir) : die(`no folder ${dir}`)).filter((f) => /^\d+/.test(f)) : []);
const refused = (e: unknown): never => die(e instanceof ClaimRefused ? e.message : String(e));
const by = () => currentSessionRole() ?? "lannon";

export const cmds = {
  // ops claim <EPIC> <kind> <value> --key <KEY> [--ref #<PR>]: holds a migration number, a part or a file for a ticket; one held by another ticket is refused, naming it.
  // ops claim next <EPIC> migration [--key <KEY>]: the next free number (above every claim, held or released, and every file in --dir); with --key, claimed in the same step.
  // ops claim list <EPIC>: what each lead holds. ops claim release <EPIC> --key <KEY>: by hand (a merge releases them by itself).
  claim(a) {
    const sub = a._[0];
    if (sub === "next") {
      const epic = epicArg(a._[1]), kind = (a._[2] ?? "migration") as ClaimKind;
      if (kind !== "migration") die("only a migration has a next number: a part or a file is claimed by name");
      if (a.key === undefined) return out({ ok: true, epic, kind, next: nextFree(epic, taken(str(a.dir))) });
      try { return out({ ok: true, epic, kind, next: claimNext(epic, keyFor(a, epic), now(), { taken: taken(str(a.dir)), ref: str(a.ref), by: by() }).value, claimed: true }); } catch (e) { return refused(e); }
    }
    if (sub === "list") {
      const epic = epicArg(a._[1]), c = readClaims(epic), h = held(c);
      if (a.json === true) return out({ ok: true, ...c, held: h });
      if (!h.length) return console.log(`Nothing is claimed on ${epic}.`);
      return console.log([`${h.length} held on ${epic}:`, ...h.map((x) => `- ${claimLine(x)}`)].join("\n"));
    }
    if (sub === "release") {
      const epic = epicArg(a._[1]), key = keyFor(a, epic);
      const kind = str(a.kind) as ClaimKind | undefined;
      if (kind && !CLAIM_KINDS.includes(kind)) die(`--kind is one of ${CLAIM_KINDS.join(", ")}`);
      return out({ ok: true, epic, key, released: release(epic, key, now(), { kind, value: str(a.value) }) });
    }
    const epic = epicArg(sub), kind = a._[1] as ClaimKind, value = a._[2];
    if (!CLAIM_KINDS.includes(kind) || !value) die(USAGE);
    try { const r = claim(epic, { kind, value, key: keyFor(a, epic), ref: str(a.ref), by: by() }, now()); out({ ok: true, epic, ...r }); } catch (e) { refused(e); }
  },
} satisfies Record<string, (a: Args) => void>;
