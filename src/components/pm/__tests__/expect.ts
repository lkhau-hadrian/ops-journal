// Just enough of vitest's API, over node:test and node:assert, for the tests
// copied from LITT's pm/frontend to run unchanged under `npm test`.
import assert from "node:assert/strict";
import { afterEach as after, describe as group, it as case_ } from "node:test";

export const describe = group;
export const it = case_;
export const afterEach = after;

function partial(actual: unknown, expected: unknown): boolean {
  if (expected === null || typeof expected !== "object") return Object.is(actual, expected);
  if (actual === null || typeof actual !== "object") return false;
  return Object.entries(expected as Record<string, unknown>).every(([k, v]) => partial((actual as Record<string, unknown>)[k], v));
}

function matchers(actual: unknown, negate: boolean) {
  const check = (pass: boolean, msg: string) => { if (pass === negate) assert.fail(`${negate ? "not " : ""}${msg}: got ${JSON.stringify(actual)}`); };
  return {
    toBe: (e: unknown) => check(Object.is(actual, e), `toBe ${JSON.stringify(e)}`),
    toEqual: (e: unknown) => { let ok = true; try { assert.deepStrictEqual(actual, e); } catch { ok = false; } check(ok, `toEqual ${JSON.stringify(e)}`); },
    toMatchObject: (e: unknown) => check(partial(actual, e), `toMatchObject ${JSON.stringify(e)}`),
    toContain: (e: unknown) => check((actual as string | unknown[]).includes(e as never), `toContain ${JSON.stringify(e)}`),
    toHaveLength: (n: number) => check((actual as unknown[]).length === n, `toHaveLength ${n}`),
    toBeUndefined: () => check(actual === undefined, "toBeUndefined"),
    toBeGreaterThan: (n: number) => check((actual as number) > n, `toBeGreaterThan ${n}`),
    toBeCloseTo: (n: number, digits = 2) => check(Math.abs((actual as number) - n) < 10 ** -digits / 2, `toBeCloseTo ${n}`),
  };
}

export function expect(actual: unknown) {
  return { ...matchers(actual, false), not: matchers(actual, true) };
}
