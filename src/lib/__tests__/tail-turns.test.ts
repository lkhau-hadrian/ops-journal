// A long chat read from its end (gh#93): the last N exchanges, the page before a turn and
// the turns after one come out the same as from a full read, wherever the chunk's edge falls.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { tailTurns, transcriptTurns, turnCount, type Turn } from "../harvest.ts";
import { exchangesBefore, lastExchanges, turnsFrom } from "../../../v2/src/lib/chat-slice.ts";

// A transcript with everything that reads differently when cut: replies written over several
// lines, a prompt sent twice inside 30 s, a pasted screenshot, Claude Code's own replies with
// no requestId, tool results, side chains, and lines that aren't messages at all.
function fixture(exchanges: number): string[] {
  const lines: object[] = [];
  let ms = Date.parse("2026-11-01T09:00:00Z"), uid = 0;
  const ts = (step = 4000) => new Date((ms += step)).toISOString();
  const say = (text: string, extra: object[] = []) => lines.push({ type: "user", uuid: `u${uid++}`, timestamp: ts(), message: { role: "user", content: [{ type: "text", text }, ...extra] } });
  const reply = (req: string | null, blocks: object[]) => lines.push({ type: "assistant", uuid: `a${uid++}`, timestamp: ts(800), ...(req ? { requestId: req } : {}), message: { model: req ? "claude-opus-5-5" : "<synthetic>", usage: { input_tokens: 3, output_tokens: 9 }, content: blocks } });
  reply("req_opening", [{ type: "text", text: "Ready when you are." }]); // before your first message
  for (let i = 0; i < exchanges; i++) {
    lines.push({ type: "attachment", timestamp: ts(10), attachment: { pad: "x".repeat(300) } });
    if (i % 7 === 3) say(`Ask ${i}`); // sent twice: the later copy wins and folds the first in
    if (i % 5 === 2) { say(`Ask ${i}`); say(`Ask ${i}`); } // three times: a fold of a fold
    say(`Ask ${i}`, i % 11 === 5 ? [{ type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgo" + String(i).repeat(40) } }] : []);
    reply(`req_${i}_a`, [{ type: "text", text: `Looking at ${i}.` }]);
    reply(`req_${i}_a`, [{ type: "tool_use", name: "Bash", input: { command: `ls ${i}`, description: `List ${i}` } }]);
    lines.push({ type: "user", uuid: `r${uid++}`, timestamp: ts(50), message: { role: "user", content: [{ type: "tool_result", content: "y".repeat(200) }] } });
    lines.push({ type: "assistant", isSidechain: true, timestamp: ts(10), requestId: `side_${i}`, message: { content: [{ type: "text", text: "side" }] } });
    reply(`req_${i}_b`, [{ type: "text", text: `Done with ${i}:\n\n${"a line of the answer. ".repeat(i % 5 + 1)}` }]);
    reply(`req_${i}_b`, [{ type: "text", text: "And one more thing." }]);
    if (i % 9 === 4) reply(null, [{ type: "text", text: "API Error: budget limit" }]);
    if (i % 13 === 6) lines.push({ type: "user", uuid: `x${uid++}`, timestamp: ts(10), message: { content: "[Request interrupted by user]" } });
    lines.push({ type: "system", timestamp: ts(5), content: "noise" }, { type: "mode", mode: "default" });
  }
  return lines.map((l) => JSON.stringify(l));
}

function write(lines: string[]): string {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "tail-turns-")), "t.jsonl");
  fs.writeFileSync(f, lines.join("\n") + "\n");
  return f;
}

const shows = (x: Turn) => !!(x.text.trim() || x.attachments?.length);
const users = (x: Turn[]) => x.filter((t) => t.role === "user").length;
const view = (x: Turn[]) => x.filter(shows);
const ids = (x: Turn[]) => x.map((t) => t.id);

test("the last N exchanges read from the end are the last N of a full read, whatever the chunk size", () => {
  const f = write(fixture(60));
  const full = view(transcriptTurns(f, null, null));
  for (const n of [1, 5, 20, 59, 60, 200]) {
    for (const start of [200, 1500, 7000, 1 << 20]) {
      const r = tailTurns(f, null, null, null, (x) => users(view(x)) > n, start);
      assert.deepEqual(lastExchanges(view(r.turns), n), lastExchanges(full, n), `n=${n} start=${start}`);
    }
  }
});

test("the chunk's edge on every line in turn: inside a reply, between a prompt and its re-sent copy", () => {
  const lines = fixture(16);
  const f = write(lines);
  const full = view(transcriptTurns(f, null, null));
  let at = fs.statSync(f).size;
  for (let i = lines.length - 1; i > 0; i--) {
    at -= Buffer.byteLength(lines[i]) + 1;
    for (const start of [fs.statSync(f).size - at + 1, fs.statSync(f).size - at - 20]) { // just before line i, and inside it
      const r = tailTurns(f, null, null, null, (x) => users(view(x)) > 2, start);
      if (r.whole) continue;
      const got = view(r.turns); // every turn it kept, not only the page: each one reads as in the full read
      assert.deepEqual(got, full.slice(full.length - got.length), `edge at line ${i}`);
    }
  }
});

test("a small page reads only the end of the file, not all of it", () => {
  const f = write(fixture(400));
  const r = tailTurns(f, null, null, null, (x) => users(view(x)) > 5, 4000);
  assert.equal(r.whole, false);
  assert.ok(r.turns.length < transcriptTurns(f, null, null).length / 4);
});

test("after a turn: that turn and everything newer, the same as a full read", () => {
  const f = write(fixture(60));
  const full = view(transcriptTurns(f, null, null));
  for (const k of [1, 2, 9, 40, full.length]) {
    const id = full[full.length - k].id;
    const r = tailTurns(f, null, null, null, (x) => view(x).some((t) => t.id === id), 300);
    assert.deepEqual(turnsFrom(view(r.turns), id), turnsFrom(full, id), `k=${k}`);
  }
});

test("scrolling up: each page of 10 before the top one joins it with no gap and no repeat", () => {
  const f = write(fixture(60));
  const full = view(transcriptTurns(f, null, null));
  const n = 10;
  let shown = lastExchanges(view(tailTurns(f, null, null, null, (x) => users(view(x)) > n, 500).turns), n);
  let all = shown.turns;
  while (shown.more) {
    const top = all[0].id;
    const r = tailTurns(f, null, null, null, (x) => { const v = view(x), i = v.findIndex((t) => t.id === top); return i >= 0 && users(v.slice(0, i)) > n; }, 500);
    shown = exchangesBefore(view(r.turns), top, n)!;
    assert.deepEqual(shown, exchangesBefore(full, top, n));
    all = [...shown.turns, ...all];
  }
  assert.deepEqual(ids(all), ids(full));
});

test("a window that starts mid-file reads the same, its lead-in included", () => {
  const lines = fixture(60);
  const f = write(lines);
  const at = (JSON.parse(lines[Math.floor(lines.length / 2)]) as { timestamp?: string }).timestamp ?? JSON.parse(lines[Math.floor(lines.length / 2) + 1]).timestamp;
  const from = new Date(Date.parse(at) + 1000).toISOString(); // ops start lands just after the prompt that opens it
  const full = view(transcriptTurns(f, from, null));
  for (const n of [3, 20, 100]) {
    const r = tailTurns(f, from, null, null, (x) => users(view(x)) > n, 300);
    assert.deepEqual(lastExchanges(view(r.turns), n), lastExchanges(full, n), `n=${n}`);
  }
});

test("the count of turns matches a full read, and keeps up as the transcript grows", async () => {
  const lines = fixture(80);
  const f = write(lines.slice(0, 500));
  assert.equal(await turnCount(f, null, null, null, shows), view(transcriptTurns(f, null, null)).length);
  // A reply half-written when it was read, then the rest of the file.
  const rest = lines.slice(500).join("\n") + "\n";
  fs.appendFileSync(f, rest.slice(0, 77));
  assert.equal(await turnCount(f, null, null, null, shows), view(transcriptTurns(f, null, null)).length);
  fs.appendFileSync(f, rest.slice(77));
  assert.equal(await turnCount(f, null, null, null, shows), view(transcriptTurns(f, null, null)).length);
});
