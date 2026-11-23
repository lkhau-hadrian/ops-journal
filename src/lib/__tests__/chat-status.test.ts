// The chat's status line (gh#149), from a real session's transcript and screens recorded in a
// scratch window on 23 Nov: thinking, writing a reply, done, and two permission dialogs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { chatStatus, readScreen as readOnly, readTurn, seenIn } from "../chat-status.ts";
import { promptOn } from "../surface.ts";

const FX = path.join(import.meta.dirname, "fixtures", "chat-status");
// The route's read: the screen, with the dialog surface.ts promptOn finds on it (gh#111).
const readScreen = (x: string) => readOnly(x, promptOn(x));
const screen = (name: string) => fs.readFileSync(path.join(FX, `${name}.txt`), "utf8");
const lines = fs.readFileSync(path.join(FX, "transcript.jsonl"), "utf8").trim().split("\n");
// The transcript as it stood at a moment. Claude Code writes one API message's blocks (thinking,
// text, tool calls) together once the message is done, each with its own earlier timestamp
// (seen live: 69 lines for the whole of a 10 s reply, then 74), so a message is in only when
// its last block is.
const lastOf = new Map<string, string>();
for (const l of lines) { const j = JSON.parse(l); if (j.message?.id) lastOf.set(j.message.id, j.timestamp); }
const upTo = (iso: string) => lines.filter((l) => { const j = JSON.parse(l); return (lastOf.get(j.message?.id) ?? j.timestamp) <= iso; });
const at = (iso: string) => Date.parse(iso);

test("your message in, nothing back yet: thinking, timed from your message", () => {
  const t = readTurn(upTo("2026-11-23T17:28:49.5Z"));
  assert.equal(t.phase, "thinking");
  assert.match(t.since ?? "", /^2026-11-23T17:28:49/);
  assert.equal(t.turnSince, t.since);
  const s = chatStatus(t, readScreen(screen("thinking")), at("2026-11-23T17:28:52Z"));
  assert.equal(s.state, "thinking");
  assert.equal(s.label, "Thinking…");
});

test("a tool call open in the transcript: Running, with its description", () => {
  const t = readTurn(upTo("2026-11-23T17:23:30Z"));
  assert.equal(t.phase, "running");
  assert.equal(t.since, "2026-11-23T17:23:22.963Z");
  assert.equal(chatStatus(t, null, at("2026-11-23T17:23:30Z")).label, "Running: Create the empty file x.txt and confirm it exists");
});

test("its result back: thinking again, from the result", () => {
  const t = readTurn(upTo("2026-11-23T17:23:53.0Z"));
  assert.equal(t.phase, "thinking");
  assert.equal(t.since, "2026-11-23T17:23:52.495Z");
});

test("a reply streaming onto the screen, not yet in the transcript: Writing, with its lines so far", () => {
  const t = readTurn(upTo("2026-11-23T17:24:45Z")); // the background job's notice started the turn
  assert.equal(t.phase, "thinking");
  const sc = readScreen(screen("writing"));
  assert.equal(sc.spinner, null);
  assert.equal(sc.done, false);
  const s = chatStatus(t, sc, at("2026-11-23T17:24:45Z"));
  assert.equal(s.state, "writing");
  assert.equal(s.label, "Writing a reply…");
  assert.match(s.draft ?? "", /^sleep 12 finished without errors\. Here is the essay\.\n\nRivers\n\nA river is water going home\./);
  assert.match(s.draft ?? "", /layer of rock as the land slowly rose around it\. Rivers also build\. When they$/);
  assert.doesNotMatch(s.draft ?? "", /Update available|❯/);
});

test("a long reply whose start has scrolled off the screen is still Writing, with what's on it", () => {
  const sc = readScreen(screen("writing-scrolled"));
  assert.equal(sc.spinner, null);
  assert.equal(sc.done, false);
  assert.match(sc.draft ?? "", /^\S/);
  assert.match(sc.draft ?? "", /could tear it apart\. A mill running too fast could overheat its millstones and$/);
  assert.equal(chatStatus(readTurn(upTo("2026-11-23T17:24:45Z")), sc, at("2026-11-23T17:24:45Z")).state, "writing");
});

test("the turn ended: Done · waiting for you, the same message's later blocks don't restart it", () => {
  const t = readTurn(upTo("2026-11-23T17:24:54Z"));
  assert.equal(t.phase, "ended");
  assert.equal(chatStatus(t, readScreen(screen("done"))).label, "Done · waiting for you");
  // thinking then text, both stamped end_turn, written a few ms apart: still ended
  const t2 = readTurn(upTo("2026-11-23T17:23:53.995Z"));
  assert.equal(t2.phase, "ended");
});

test("the screen's done line wins over a transcript a beat behind it", () => {
  const t = readTurn(upTo("2026-11-23T17:24:45Z"));
  assert.equal(chatStatus(t, readScreen(screen("done"))).state, "done");
});

test("the spinner's own clock and a thinking flag are read", () => {
  const sc = readScreen(screen("thinking"));
  assert.deepEqual(sc.spinner, { secs: 3, thinking: true });
  assert.deepEqual(readScreen("✻ Marinating… (1m 29s · ↓ 6.1k tokens)\n───\n❯ \n───").spinner, { secs: 89, thinking: false });
});

test("a Bash permission dialog: Stuck, naming the command", () => {
  const sc = readScreen(screen("permission-bash"));
  assert.equal(sc.dialog?.kind, "permission");
  const s = chatStatus(readTurn(upTo("2026-11-23T17:23:30Z")), sc);
  assert.equal(s.state, "stuck");
  assert.equal(s.label, "Stuck: asking permission for touch /tmp/mc149/x.txt && ls -l /tmp/mc149/x.txt. Answer in its terminal");
});

test("a file permission dialog: Stuck, in its own words", () => {
  const s = chatStatus(readTurn(lines), readScreen(screen("permission-write")));
  assert.equal(s.label, "Stuck: asking permission to create notes.md. Answer in its terminal");
});

test("no dialog on a plain screen", () => {
  assert.equal(readScreen(screen("writing")).dialog, null);
  assert.equal(readScreen(screen("done")).dialog, null);
});

test("nothing written for 6 min mid-turn: Quiet, saying what it's still on", () => {
  const t = readTurn(upTo("2026-11-23T17:23:30Z"));
  const s = chatStatus(t, readScreen("❯ x\n\n⏺ Bash(sleep 600)\n───\n❯ \n───"), at("2026-11-23T17:29:30Z"));
  assert.equal(s.state, "quiet");
  assert.equal(s.label, "Quiet for 6 min");
  assert.equal(s.doing, "still on Running: Create the empty file x.txt and confirm it exists");
  // an ended turn is never quiet, however long ago
  assert.equal(chatStatus(readTurn(upTo("2026-11-23T17:24:54Z")), null, at("2026-11-23T19:00:00Z")).state, "done");
});

test("Sent means seen: a prompt in the transcript holding your message", () => {
  const t = readTurn(lines);
  assert.ok(seenIn(t.prompts, "Create the file /tmp/mc149/notes.md containing the single line hello.", "2026-11-23T17:35:32Z"));
  assert.equal(seenIn(t.prompts, "Create the file /tmp/mc149/notes.md containing the single line hello.", "2026-11-23T17:40:00Z"), null, "an older copy isn't this one");
  assert.equal(seenIn(t.prompts, "Something it never got", "2026-11-23T17:35:32Z"), null);
  assert.ok(!t.prompts.some((p) => p.text.startsWith("<")), "a background job's notice isn't your message");
});

test("the trust question and a login are Stuck too, in their own words", () => {
  const t = readTurn([]);
  assert.equal(chatStatus(t, readOnly(" Is this a project you created or one you trust?", { kind: "trust", text: "" })).label, "Stuck: at the trust-this-folder question. Answer in its terminal");
  assert.equal(chatStatus(t, readOnly(" Please run /login", { kind: "login", text: "" })).label, "Stuck: it needs a login. Answer in its terminal");
});
