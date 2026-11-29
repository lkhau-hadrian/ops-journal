// Revive covers a plain launched session (gh#297): a window `ops launch gh#N` opened, with no role,
// seat or worker, whose last turn ended on "Connection lost" gets carry-on 1 in one beat, through
// the real reviveBeat, a tmux server of its own (tmux -L mc-test-<pid>) and a transcript on disk.
// The stand-in for Claude shows an idle screen with the error, then prints back what's typed.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

const home = fs.mkdtempSync(path.join(os.tmpdir(), "ops-revive-plain-"));
process.env.OPS_HOME = home;
process.env.OPS_TMUX_LABEL = `mc-test-revive-${process.pid}`;
const tmux = await import("../tmux.ts");
const store = await import("../store.ts");
const revive = await import("../revive-beat.ts"), { reviveBeat } = revive;
const { CARRY_ON } = await import("../revive.ts");
const { screenOf } = await import("../surface.ts");
const have = !!tmux.tmuxBin();
after(() => { if (have) tmux.killServerForTests(); });
const wait = (ms: number) => new Promise((f) => setTimeout(f, ms));

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const SCREEN = [
  "⏺ Tidying an unused import out of that test, then writing the peers tests",
  "  ⎿  API Error: Connection lost mid-response. The response above may be incomplete.",
  "",
  "────────────────────────────────────────",
  "❯ ",
  "────────────────────────────────────────",
  "  ⏵⏵ auto mode on (shift+tab to cycle)",
];

test("a plain launched session ending on 'Connection lost' gets carry-on 1 within a beat", { skip: !have }, async () => {
  const t = store.createTicket({ title: "Revive covers plain sessions", aliases: ["gh#297"], source: "github" });
  const seg = "s_plain1", name = tmux.sessionName(t.id, seg), surface = `tmux:${name}`;
  // Its transcript: a turn, then Claude's own API error, four minutes ago.
  const session = "00000000-0000-4000-8000-000000000297", tx = path.join(home, `${session}.jsonl`);
  fs.writeFileSync(tx, [
    { type: "user", timestamp: ago(6), sessionId: session, message: { role: "user", content: "Start #297" } },
    { type: "assistant", timestamp: ago(5), sessionId: session, message: { role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text: "Tidying an unused import out of that test" }] } },
    { type: "assistant", timestamp: ago(4), sessionId: session, isApiErrorMessage: true, message: { role: "assistant", content: [{ type: "text", text: "API Error: Connection lost mid-response. The response above may be incomplete." }] } },
  ].map((x) => JSON.stringify(x)).join("\n") + "\n");
  // A plain segment: no role, no seat, no worker, as `ops launch gh#N` opens one.
  t.segments.push({ id: seg, started_at: ago(30), ended_at: null, session_id: session, term_id: null, surface_id: surface, session_ref: tx, cwd: "/tmp", git_branch: null, git_start_sha: null, git_end_sha: null, commits: [], usage: null, stop_reason: null });
  store.saveTicket(t);
  // Claude's box, as typeAndSubmit reads it: what's typed shows in the ❯ line; Enter clears it and the stand-in says what it got.
  const script = path.join(home, "claude-standin.mjs");
  fs.writeFileSync(script, `const top = ${JSON.stringify(SCREEN.slice(0, 3))}, rule = ${JSON.stringify(SCREEN[3])}, foot = ${JSON.stringify(SCREEN[6])};
let buf = "", got = [];
const draw = () => process.stdout.write("\\x1b[2J\\x1b[H" + [...top, ...got.map((g) => "got:[" + g + "]"), rule, "❯ " + buf, rule, foot].join("\\n"));
process.stdin.setRawMode(true); process.stdin.setEncoding("utf8"); draw();
process.stdin.on("data", (d) => { for (const c of d.replace(/\\x1b\\[20[01]~/g, "")) { if (c === "\\r" || c === "\\n") { if (buf) { got.push(buf); buf = ""; } } else buf += c; } draw(); });
`);
  tmux.startSession({ name, cwd: "/tmp", command: [process.execPath, script], ticket: t.id, segment: seg, title: "gh#297 session" });
  for (let i = 0; i < 40 && !(screenOf(surface, 40) ?? "").includes("API Error"); i++) await wait(50);

  const done = reviveBeat(new Set([surface]));
  assert.ok(done.some((l) => /: carry-on 1$/.test(l)), done.join("\n"));
  let screen = "";
  for (let i = 0; i < 60 && !screen.includes("got:["); i++) { await wait(50); screen = screenOf(surface, 40) ?? ""; }
  assert.match(screen, new RegExp(`got:\\[${CARRY_ON.replace(/[.]/g, "\\.")}\\]`), "the carry-on went into its window");
  assert.ok(store.getTicket(t.id)!.changelog.some((c) => /typed a carry-on \(try 1 of 2\)/.test(c.text)), "a line on its ticket");
});

test("a plain session restarts with its own launch env and no --disallowedTools; a loop seat keeps its denies", () => {
  const { resumeOf } = revive;
  const t = store.createTicket({ title: "x", aliases: ["gh#297"], source: "github" });
  const g = { id: "s_r", started_at: ago(1), ended_at: null, session_id: "abc-123", term_id: null, surface_id: "tmux:mc-1-s_r", session_ref: null, cwd: "/repo/wt", git_branch: null, git_start_sha: null, git_end_sha: null, commits: [], usage: null, stop_reason: null };
  const plain = resumeOf({ t, g });
  assert.match(plain, new RegExp(`^cd '/repo/wt' && OPS_BIN='[^']+' OPS_LAUNCH_TICKET='${t.id}' `));
  assert.match(plain, /claude --resume 'abc-123'$/, "no --disallowedTools");
  assert.match(resumeOf({ t, g: { ...g, seat_id: "seat:GH#297:builder" } }), /claude --resume 'abc-123' --disallowedTools /);
});
