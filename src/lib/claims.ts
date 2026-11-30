// What each task lead on an epic holds (gh#400 FLOOR-8): ~/.ops/claims/<EPIC>.json, one list of
// claims (a migration number, a part, a file) each with the ticket that holds it. `ops claim` writes
// it under the file's lock, a second claim of a held value is refused naming its holder, and a claim
// is released when the PR carrying it merges (the heartbeat's crew beat) or by `ops claim release`.
// Released claims stay in the file, so a migration number once used is never handed out again. Server only.
import fs from "node:fs";
import path from "node:path";
import { readJson, writeJson } from "./atomic.ts";
import { withLock } from "./lock.ts";
import { OPS_HOME } from "./store.ts";

export const CLAIM_KINDS = ["migration", "part", "file"] as const;
export type ClaimKind = (typeof CLAIM_KINDS)[number];
export type Claim = { kind: ClaimKind; value: string; key: string; at: string; ref?: string; by?: string; released?: string };
export type Claims = { epic: string; claims: Claim[] };

/** A migration number's width when nothing on the epic says otherwise: 00032. */
const WIDTH = 5;
const safe = (epic: string) => epic.toUpperCase().replace(/[^A-Z0-9_-]/g, "_");
const dir = () => path.join(OPS_HOME, "claims");
export const claimsFile = (epic: string) => path.join(dir(), `${safe(epic)}.json`);

export class ClaimRefused extends Error {}

/** The epic's claims, an empty list when it has none. */
export function readClaims(epic: string): Claims {
  try { const c = readJson<Claims>(claimsFile(epic)); return { epic: c.epic ?? epic.toUpperCase(), claims: Array.isArray(c.claims) ? c.claims : [] }; } catch { return { epic: epic.toUpperCase(), claims: [] }; }
}
/** Every epic that has a claims file. */
export const claimEpics = () => (fs.existsSync(dir()) ? fs.readdirSync(dir()).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)) : []);
/** The claims still held: not released. */
export const held = (c: Claims) => c.claims.filter((x) => !x.released);

/** One value as it's compared: a migration's digits at the epic's width, a file's path without ./, a part's id in lower case. */
export function normal(kind: ClaimKind, value: string, width = WIDTH): string {
  const v = value.trim();
  if (kind === "migration") { const n = v.match(/^\d+/)?.[0] ?? (() => { throw new ClaimRefused(`a migration claim is its number (00032), not "${v}"`); })(); return n.padStart(width, "0"); }
  if (kind === "file") return v.replace(/^\.\//, "").replace(/\/+$/, "");
  return v.toLowerCase();
}
const widthOf = (c: Claims) => Math.max(WIDTH, ...c.claims.filter((x) => x.kind === "migration").map((x) => x.value.length));

/** "ENTAPPS-320 (#212), since 30 Nov": who holds a claim, in a refusal or a brief. */
export const holderOf = (x: Claim) => `${x.key}${x.ref ? ` (${x.ref})` : ""}, since ${new Date(x.at).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "America/Los_Angeles" })}`;

function edit<T>(epic: string, f: (c: Claims) => T): T {
  fs.mkdirSync(dir(), { recursive: true });
  return withLock(claimsFile(epic), () => { const c = readClaims(epic); const r = f(c); writeJson(claimsFile(epic), c); return r; });
}

/** The next migration number no claim has had, held or released, and above every number already in `taken` (a migrations folder's). */
export function nextOf(c: Claims, taken: string[] = []): string {
  const nums = [...c.claims.filter((x) => x.kind === "migration").map((x) => x.value), ...taken.map((t) => t.match(/^\d+/)?.[0]).filter((x): x is string => !!x)];
  const width = Math.max(widthOf(c), ...nums.map((n) => n.length));
  return String(Math.max(0, ...nums.map(Number)) + 1).padStart(width, "0");
}
export const nextFree = (epic: string, taken: string[] = []) => nextOf(readClaims(epic), taken);

/** A claim for `key`: refused, naming the holder, when another ticket holds the value; the same ticket's again is the one it has. */
export function claim(epic: string, x: { kind: ClaimKind; value: string; key: string; ref?: string; by?: string }, at: string): { claim: Claim; fresh: boolean } {
  if (!CLAIM_KINDS.includes(x.kind)) throw new ClaimRefused(`a claim is a ${CLAIM_KINDS.join(", a ")}; not "${x.kind}"`);
  return edit(epic, (c) => {
    const value = normal(x.kind, x.value, widthOf(c)), key = x.key.toUpperCase();
    const had = held(c).find((y) => y.kind === x.kind && normal(y.kind, y.value, widthOf(c)) === value);
    if (had && had.key !== key) throw new ClaimRefused(`${x.kind} ${value} on ${c.epic} is held by ${holderOf(had)}: ${x.kind === "migration" ? `take the next free one (ops claim next ${c.epic} migration --key ${key})` : `ask ${had.key}'s task lead or your project manager`}`);
    if (had) { if (x.ref && !had.ref) had.ref = x.ref; return { claim: had, fresh: false }; }
    const n: Claim = { kind: x.kind, value, key, at, ...(x.ref ? { ref: x.ref } : {}), ...(x.by ? { by: x.by } : {}) };
    c.claims.push(n);
    return { claim: n, fresh: true };
  });
}

/** `ops claim next <EPIC> migration --key <KEY>`: the next free number, claimed in the same lock, so two leads never take one. */
export function claimNext(epic: string, key: string, at: string, o: { taken?: string[]; ref?: string; by?: string } = {}): Claim {
  return edit(epic, (c) => {
    const n: Claim = { kind: "migration", value: nextOf(c, o.taken), key: key.toUpperCase(), at, ...(o.ref ? { ref: o.ref } : {}), ...(o.by ? { by: o.by } : {}) };
    c.claims.push(n);
    return n;
  });
}

/** Releases a ticket's held claims on the epic (one value, when given); the ones released. */
export function release(epic: string, key: string, at: string, o: { kind?: ClaimKind; value?: string } = {}): Claim[] {
  if (!fs.existsSync(claimsFile(epic))) return [];
  return edit(epic, (c) => {
    const out = held(c).filter((x) => x.key === key.toUpperCase() && (!o.kind || x.kind === o.kind) && (!o.value || normal(x.kind, x.value, widthOf(c)) === normal(x.kind, o.value, widthOf(c))));
    for (const x of out) x.released = at;
    return out;
  });
}

/** On merge (the crew beat): every claim held under a merged sub-task's key, or naming a merged PR (#212), is released, on whichever epic it sits. */
export function releaseMerged(merged: { key: string; pr?: number }[], at: string): Claim[] {
  const keys = new Set(merged.map((m) => m.key.toUpperCase())), prs = new Set(merged.flatMap((m) => (m.pr ? [`#${m.pr}`] : [])));
  const out: Claim[] = [];
  for (const e of claimEpics()) {
    if (!held(readClaims(e)).some((x) => keys.has(x.key) || (x.ref && prs.has(x.ref)))) continue;
    out.push(...edit(e, (c) => { const r = held(c).filter((x) => keys.has(x.key) || (x.ref && prs.has(x.ref))); for (const x of r) x.released = at; return r; }));
  }
  return out;
}

/** The claims in a brief or the CLI: one line each, the holder's key first. */
export const claimLine = (x: Claim) => `${x.key}: ${x.kind} ${x.value}${x.ref ? ` (${x.ref})` : ""}`;
