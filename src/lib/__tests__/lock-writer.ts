// One writer for lock.test.ts, run as its own process: `rounds` times read → wait → change →
// save on one file. mode "lock": the whole round under withLock, on a counter file. "none": the
// same, no lock. "crew": readCrew → wait (outside any lock, as the heartbeat waits on GitHub) →
// a log line → saveCrew. Not a test itself (the suite runs *.test.ts only).
import fs from "node:fs";
import path from "node:path";
import { sleepSync, writeJson } from "../atomic.ts";
import { withLock } from "../lock.ts";

const [mode, file, tag, rounds] = process.argv.slice(2);
const { log, readCrew, saveCrew } = await import("../crew.ts");
const pause = () => sleepSync(1 + Math.floor(Math.random() * 3));
// Both writers start their rounds together (gh#263): a process can take a second or two to start
// under the full suite, long enough for the other to finish all its rounds alone, and then nothing races.
const ready = (t: string) => path.join(process.env.OPS_HOME!, `${path.basename(file)}.${t}.ready`);
fs.writeFileSync(ready(tag), "");
for (const end = Date.now() + 30_000; !["a", "b"].every((t) => fs.existsSync(ready(t))); ) { if (Date.now() > end) throw new Error("the other writer never started"); sleepSync(5); }
for (let i = 0; i < Number(rounds); i++) {
  if (mode === "crew") {
    const c = readCrew(file);
    pause();
    log(c, `${tag} ${i}`);
    saveCrew(c);
    continue;
  }
  const round = () => {
    const n = (JSON.parse(fs.readFileSync(file, "utf8")) as { n: number }).n;
    pause();
    writeJson(file, { n: n + 1 });
  };
  if (mode === "lock") withLock(file, round); else round();
}
