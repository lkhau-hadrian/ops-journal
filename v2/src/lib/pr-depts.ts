// Which department a PR's ticket belongs to (#77), the way the board files it: a ticket on a
// department's board is that department's; Mission Control's own issues (gh#N) are Mission
// Control's; any other Jira key by its title tag or label, else its parent's (a PR is often
// for a sub-task, and "Sign-in: log the real callback failure" carries no tag, but its
// parent "[People Ops] - LMS: …" does). One Jira search for the keys not seen before, each
// answer kept for an hour: a ticket doesn't change department. Server only.
import { deptIdOf } from "@/lib/departments";
import { trackerJira, type Issue } from "@/lib/pm/jira";
import { MC } from "./depts";

const HOUR = 3_600_000;
type Seen = Map<string, { dept: string | null; at: number }>;
const g = globalThis as unknown as { __mcPrDepts?: Seen };

type WithParent = Issue & { fields: Issue["fields"] & { parent: { key: string; fields?: { summary?: string } } | null } };

export async function deptsOfTickets(keys: string[], board: Map<string, string>, now = Date.now()): Promise<Map<string, string | null>> {
  const seen = (g.__mcPrDepts ??= new Map());
  const out = new Map<string, string | null>();
  const ask: string[] = [];
  for (const k of new Set(keys)) {
    if (k.startsWith("gh#")) out.set(k, MC.id);
    else if (board.has(k)) out.set(k, board.get(k)!);
    else { const s = seen.get(k); if (s && now - s.at < HOUR) out.set(k, s.dept); else ask.push(k); }
  }
  const jira = trackerJira();
  if (ask.length && jira) {
    // A key Jira doesn't know fails the whole search, so on a refusal each key is asked alone.
    const read = (ks: string[]) => jira.search(`key in (${ks.join(",")})`, ["summary", "labels", "parent"]) as Promise<WithParent[]>;
    const found = await read(ask).catch(async () => (await Promise.all(ask.map((k) => read([k]).catch(() => [])))).flat());
    const got = new Map(found.map((i) => [i.key, i]));
    const parents = [...new Set(found.map((i) => i.fields.parent?.key).filter((k): k is string => !!k))];
    const pDept = parents.length ? await deptsOfTickets(parents, board, now) : new Map<string, string | null>();
    for (const k of ask) {
      const i = got.get(k);
      const dept = !i ? null : deptIdOf(i.fields.summary, i.fields.labels)
        ?? (i.fields.parent ? (board.get(i.fields.parent.key) ?? pDept.get(i.fields.parent.key) ?? deptIdOf(i.fields.parent.fields?.summary ?? "")) : null);
      seen.set(k, { dept, at: now });
      out.set(k, dept);
    }
  }
  return out;
}
