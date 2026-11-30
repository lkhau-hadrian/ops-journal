// The rebase board (gh#415, FLOOR-12): a rebase that went back to its Builder with conflicts holds the
// files that conflicted until it's pushed, so a second PR's rebase on the same files waits instead of
// racing it (two Builders resolving the same file at once, and the second resolution stale the moment
// the first lands). MC's hot-file board counts these holds too (hot-files.ts). And Lannon's D2 switch:
// a clean rebase pushed with no Reviewer pass, per repo, off unless he turns it on. In ~/.ops. Server only.
import fs from "node:fs";
import path from "node:path";
import { readJson, writeJson } from "./atomic.ts";
import { withLock } from "./lock.ts";
import { OPS_HOME, now } from "./store.ts";

export type RebaseHold = { repo: string; key: string; step?: string; sub: string; pr: number; files: string[]; since: string };

export const rebaseFile = () => process.env.OPS_REBASES ?? path.join(OPS_HOME, "rebases.json");
export const readRebases = (): RebaseHold[] => { try { return readJson<{ held?: RebaseHold[] }>(rebaseFile()).held ?? []; } catch { return []; } };
const change = <T>(fn: (h: RebaseHold[]) => { held: RebaseHold[]; out: T }): T => withLock(rebaseFile(), () => {
  const r = fn(readRebases());
  fs.mkdirSync(path.dirname(rebaseFile()), { recursive: true });
  writeJson(rebaseFile(), { held: r.held });
  return r.out;
});

/** Holds these files for the PR's rebase; null when it may go, else the hold in its way (another PR, same repo, a file in common). */
export function holdRebase(h: Omit<RebaseHold, "since">, at = now()): RebaseHold | null {
  return change((held) => {
    const by = held.find((x) => x.repo === h.repo && x.pr !== h.pr && x.files.some((f) => h.files.includes(f)));
    if (by) return { held, out: by };
    return { held: [...held.filter((x) => !(x.repo === h.repo && x.pr === h.pr)), { ...h, since: at }], out: null };
  });
}

/** The PR's rebase is pushed (or its PR left): its files are free. */
export function releaseRebase(repo: string, pr: number): boolean {
  if (!readRebases().some((x) => x.repo === repo && x.pr === pr)) return false;
  return change((held) => ({ held: held.filter((x) => !(x.repo === repo && x.pr === pr)), out: true }));
}

/** "waits on src/a.go: PR #212's rebase (ENTAPPS-293 S1) holds it until it's pushed". */
export const holdLine = (files: string[], by: RebaseHold) => {
  const f = files.find((x) => by.files.includes(x)) ?? by.files[0];
  return `waits on ${f}: PR #${by.pr}'s rebase (${by.key}${by.step ? ` ${by.step}` : ""}) holds it until it's pushed`;
};

// ── D2: a clean rebase goes to the PR without a Reviewer pass, per repo ─────

export const switchFile = () => process.env.OPS_FOLLOW ?? path.join(OPS_HOME, "follow-main.json");
type Switch = { push: { repo: string; by: string; because: string; at: string }[] };
export const readSwitch = (): Switch => { try { return { push: readJson<Partial<Switch>>(switchFile()).push ?? [] }; } catch { return { push: [] }; } };
/** Whether Lannon turned D2 on for this repo (owner/name). Off unless he did. */
export const pushOn = (slug: string) => !!slug && readSwitch().push.some((x) => x.repo.toLowerCase() === slug.toLowerCase());
export function setPush(slug: string, on: boolean, word: { by: string; because: string }, at = now()): Switch {
  return withLock(switchFile(), () => {
    const s = readSwitch();
    s.push = [...s.push.filter((x) => x.repo.toLowerCase() !== slug.toLowerCase()), ...(on ? [{ repo: slug, ...word, at }] : [])];
    fs.mkdirSync(path.dirname(switchFile()), { recursive: true });
    writeJson(switchFile(), s);
    return s;
  });
}
