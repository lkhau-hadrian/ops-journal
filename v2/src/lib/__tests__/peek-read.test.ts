// The hover peek's reading (gh#201): steps in plain words (never a raw command), what a seat is on,
// its totals and turn start from the transcript, git's shortstat, and where the card goes on the map.
import assert from "node:assert/strict";
import test from "node:test";
import { commandWord, onLine, parseShortstat, pastOf, placePeek, readPeek, stepOf } from "../peek-read.ts";

test("a step in plain past-tense words; a shell command by what it does, never raw", () => {
  const cwd = "/Users/x/repos/mc";
  assert.equal(stepOf("Edit", { file_path: "/Users/x/repos/mc/src/lib/ink-blocks.ts" }, cwd), "Edited src/lib/ink-blocks.ts");
  assert.equal(stepOf("Read", { file_path: "/elsewhere/doc-frame.ts" }, cwd), "Read doc-frame.ts");
  assert.equal(stepOf("Bash", { command: "npm test", description: "Run the full tests" }), "Ran the full tests");
  assert.equal(stepOf("Bash", { command: "python3 - <<'EOF'\nprint(1)\nEOF" }), "Ran a script");
  assert.equal(commandWord("cd /tmp && npm test 2>&1 | tail"), "Ran the tests");
  assert.equal(commandWord("npm run -s typecheck"), "Ran the typecheck");
  assert.equal(commandWord("git -C /r log --oneline"), "Ran git log", "past a flag's value to the subcommand");
  assert.equal(commandWord("git diff --stat"), "Ran git diff");
  assert.equal(commandWord("gh pr view 12"), "Checked GitHub (gh pr view)");
  assert.equal(commandWord("curl -s localhost:3002/api/state"), "Made a web request");
  assert.equal(commandWord("curl -s https://api.github.com/x"), "Called api.github.com");
  assert.equal(commandWord("sed -n 1,40p a.ts"), "Read a file");
  for (const c of ["python3 - <<'EOF'", "node -e 'x'", "$(weird) stuff"]) assert.doesNotMatch(commandWord(c), /<<|EOF|\$\(/);
  assert.equal(stepOf("Grep", { pattern: "STATE_WORD" }), "Searched for “STATE_WORD”");
  assert.equal(stepOf("TodoWrite", {}), "Updated its to-do list");
  assert.equal(pastOf("Check the build"), "Checked the build");
  assert.equal(pastOf("Copy ~/.ops"), "Copied ~/.ops");
  assert.equal(pastOf("Wire StatusDot into the headers"), "Wired StatusDot into the headers");
  assert.equal(pastOf("Running tests"), "Running tests", "not an imperative: as it is");
  assert.equal(pastOf("Replacement and concurrent-claim tests; run them"), "Replacement and concurrent-claim tests; run them", "not a known verb: as it is");
  assert.equal(pastOf("Fakes store the writer id"), "Fakes store the writer id");
  assert.equal(pastOf("File hourly report"), "Filed hourly report");
  assert.equal(pastOf("Stop the preview"), "Stopped the preview");
});

test("what it's on: its newest plan line, else its first sentence, as plain text", () => {
  assert.equal(onLine("Both typechecks pass. Next I'm writing the **peek route** and its test."), "Next I'm writing the peek route and its test.");
  assert.equal(onLine("Piece 2 of ink: the frame reports where its blocks are.\n\n| a | b |"), "Piece 2 of ink: the frame reports where its blocks are.");
  assert.equal(onLine("The tests pass on main. Everything is green."), "The tests pass on main.");
  assert.equal(onLine("Both pass.\n\nNow the full checks:\n- npm test"), "Now the full checks", "a plan line that leads into a list, without its colon");
  assert.equal(onLine(""), null);
});

test("the transcript read: steps newest first, four of them, the turn's start, totals, and sub-agents left out", () => {
  const L = (o: object) => JSON.stringify(o);
  const tool = (ts: string, name: string, input: object, id = ts) => L({ type: "assistant", timestamp: ts, requestId: id, message: { usage: { output_tokens: 10, input_tokens: 5 }, content: [{ type: "tool_use", name, input }] } });
  const lines = [
    L({ type: "user", timestamp: "2026-11-29T01:00:00Z", message: { content: "build the peek" } }),
    tool("2026-11-29T01:01:00Z", "Read", { file_path: "/r/a.ts" }),
    L({ type: "assistant", timestamp: "2026-11-29T01:02:00Z", requestId: "t", message: { content: [{ type: "text", text: "Now I'm wiring the route." }] } }),
    tool("2026-11-29T01:03:00Z", "Edit", { file_path: "/r/b.ts" }),
    tool("2026-11-29T01:04:00Z", "Bash", { command: "npm test" }),
    tool("2026-11-29T01:05:00Z", "Grep", { pattern: "x" }),
    tool("2026-11-29T01:06:00Z", "Write", { file_path: "/r/c.ts" }),
    L({ type: "assistant", isSidechain: true, timestamp: "2026-11-29T01:07:00Z", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: "/r/side.ts" } }] } }),
    L({ type: "user", timestamp: "2026-11-29T01:06:30Z", message: { content: [{ type: "tool_result", tool_use_id: "x" }] } }),
  ];
  const r = readPeek(lines, null, "/r");
  assert.deepEqual(r.steps.map((s) => s.what), ["Wrote c.ts", "Searched for “x”", "Ran the tests", "Edited b.ts"]);
  assert.equal(r.on, "Now I'm wiring the route.");
  assert.equal(r.since, "2026-11-29T01:00:00Z", "a tool result is not his message");
  assert.equal(r.lastAt, "2026-11-29T01:06:00Z");
  assert.equal(r.turns, 6);
  assert.equal(r.tokens, 75);
  assert.equal(readPeek(lines, "2026-11-29T01:05:00Z").steps.length, 2, "only from the session's start");
});

test("git's shortstat, and an empty diff is nothing changed", () => {
  assert.deepEqual(parseShortstat(" 4 files changed, 120 insertions(+), 30 deletions(-)"), { files: 4, add: 120, del: 30 });
  assert.deepEqual(parseShortstat(" 1 file changed, 2 insertions(+)"), { files: 1, add: 2, del: 0 });
  assert.deepEqual(parseShortstat(""), { files: 0, add: 0, del: 0 });
});

test("the peek goes beside its card, never over it, inside the map, at any zoom", () => {
  const box = { left: 8, top: 60, right: 1192, bottom: 792 }, peek = { w: 320, h: 300 };
  const over = (c: { x: number; y: number; w: number; h: number }, p: { x: number; y: number }) => p.x < c.x + c.w && p.x + peek.w > c.x && p.y < c.y + c.h && p.y + peek.h > c.y;
  const inside = (p: { x: number; y: number }) => p.x >= box.left && p.x + peek.w <= box.right && p.y >= box.top && p.y + peek.h <= box.bottom;
  for (const [k, c] of [[0.5, { x: 400, y: 300, w: 120, h: 50 }], [1, { x: 900, y: 200, w: 240, h: 100 }], [2, { x: 300, y: 500, w: 480, h: 200 }], [2, { x: 40, y: 80, w: 480, h: 200 }]] as const) {
    const p = placePeek(c, box, peek);
    assert.ok(!over(c, p), `zoom ${k}: not over its card (${p.side})`);
    assert.ok(inside(p), `zoom ${k}: inside the map (${p.side})`);
  }
  assert.equal(placePeek({ x: 100, y: 300, w: 200, h: 80 }, box, peek).side, "right");
  assert.equal(placePeek({ x: 1000, y: 300, w: 180, h: 80 }, box, peek).side, "left", "flips to the side with room");
  assert.equal(placePeek({ x: 1300, y: 300, w: 200, h: 80 }, box, peek).side, "none", "a card off the map has no peek");
});
