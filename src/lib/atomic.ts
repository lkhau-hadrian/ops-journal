// Every ~/.ops JSON file is written whole or not at all: to a temp file beside it, flushed,
// then renamed over the old one, so a reader (the app polling every few seconds, the
// heartbeat, an agent's `ops` command) never reads half a file. Writing in place, a read in
// the middle of a write threw "Unexpected end of JSON input" (67 times in the app's log by
// 8 Nov). Ported from Trailboss's lib/atomic.ts (cowboy-scripts), docs/trailboss.md take 1.
// Server only.
import fs from "node:fs";
import path from "node:path";

export function writeFileAtomic(file: string, data: string, mode?: number): void {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
  try {
    const fd = fs.openSync(tmp, "w", mode);
    try { fs.writeFileSync(fd, data); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

/** A value as the JSON files in ~/.ops are written: two-space indent, a trailing newline. */
export const writeJson = (file: string, value: unknown) => writeFileAtomic(file, JSON.stringify(value, null, 2) + "\n");

const WAIT = new Int32Array(new SharedArrayBuffer(4));
/** Blocks this thread for ms: the ops CLI and the heartbeat are synchronous throughout. */
export const sleepSync = (ms: number) => { Atomics.wait(WAIT, 0, 0, ms); };

/**
 * A ~/.ops JSON file, read again once a few milliseconds later if it doesn't parse: a writer
 * still on the old in-place code (a heartbeat or an `ops` started before this file existed)
 * may be halfway through it. Throws if the second read fails too, or if the file is missing.
 */
export function readJson<T>(file: string): T {
  try { return JSON.parse(fs.readFileSync(file, "utf8")) as T; } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") throw e;
    sleepSync(5);
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  }
}
