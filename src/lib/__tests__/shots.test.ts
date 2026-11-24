// Screenshots handed to a session from the app (gh#162): the chat's and the live terminal's go
// through one saver, with one set of limits, and the terminal types their paths as a Mac terminal
// types a dropped file.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.OPS_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "ops-shots-"));
const { createTicket, getTicket, readEvents } = await import("../store.ts");
const { saveShots } = await import("../shots.ts");
const { MAX_SHOT, MAX_SHOTS, refuseShots, typedPaths } = await import("../shot-rules.ts");

const png = (name = "Screenshot.png", bytes = 64) => new File([new Uint8Array(bytes).fill(7)], name, { type: "image/png" });

test("the limits: png, jpg, gif and webp, 15 MB each, 8 at a time; the first reason is the one given", () => {
  assert.equal(refuseShots([png(), { name: "a.jpg", type: "image/jpeg", size: 1 }, { name: "b.gif", type: "image/gif", size: 1 }, { name: "c.webp", type: "image/webp", size: 1 }]), null);
  assert.equal(refuseShots([{ name: "big.png", type: "image/png", size: MAX_SHOT }]), null, "15 MB exactly goes in");
  assert.equal(refuseShots([{ name: "big.png", type: "image/png", size: MAX_SHOT + 1 }]), "big.png is over 15 MB");
  assert.equal(refuseShots([png(), { name: "notes.pdf", type: "application/pdf", size: 10 }]), "notes.pdf isn't an image (png, jpg, gif or webp)");
  assert.equal(refuseShots([{ name: "", type: "image/svg+xml", size: 10 }]), "that file isn't an image (png, jpg, gif or webp)");
  assert.equal(refuseShots(Array.from({ length: MAX_SHOTS + 1 }, () => png())), "at most 8 images in one message");
});

test("typed paths: one space between and one after, as a dropped file is typed; shell specials escaped", () => {
  assert.equal(typedPaths(["/Users/x/.ops/artifacts/286/paste-20261123T101500-t1.png"]), "/Users/x/.ops/artifacts/286/paste-20261123T101500-t1.png ");
  assert.equal(typedPaths(["/a/drop-1.png", "/a/drop-2.png"]), "/a/drop-1.png /a/drop-2.png ");
  assert.equal(typedPaths(["/Users/A B/x(1).png"]), "/Users/A\\ B/x\\(1\\).png ");
});

test("the terminal's two dropped PNGs: saved in the ticket's folder, recorded as screenshots, the event logged once", async () => {
  const t = createTicket({ title: "drops" });
  const r = await saveShots(t, [png("one.png", 10), png("two.png", 20)], { prefix: "drop", mark: "t", label: "Dropped on the terminal", from: "terminal" });
  assert.ok(Array.isArray(r));
  assert.equal(r.length, 2);
  for (const [i, x] of r.entries()) {
    assert.match(x.file, new RegExp(`^drop-\\d{8}T\\d{6}-t${i + 1}\\.png$`));
    assert.equal(x.full, path.join(process.env.OPS_HOME!, "artifacts", t.id, x.file));
    assert.equal(fs.statSync(x.full).size, i ? 20 : 10);
  }
  const saved = getTicket(t.id)!.artifacts;
  assert.deepEqual(saved.map((a) => [a.kind, a.path]), r.map((x) => ["screenshot", x.file]));
  assert.match(saved[0].label!, /^Dropped on the terminal \d\d:\d\d · one\.png$/);
  const ev = readEvents().filter((e) => e.type === "artifact.add" && e.ticket_id === t.id);
  assert.deepEqual(ev.map((e) => e.data), [{ kind: "screenshot", count: 2, from: "terminal" }]);
});

test("a refusal writes nothing: no file, no artifact", async () => {
  const t = createTicket({ title: "refused" });
  const r = await saveShots(t, [png(), new File(["x"], "notes.txt", { type: "text/plain" })], { prefix: "paste", label: "Pasted in the terminal", from: "terminal" });
  assert.equal(r, "notes.txt isn't an image (png, jpg, gif or webp)");
  const dir = path.join(process.env.OPS_HOME!, "artifacts", t.id);
  assert.equal(fs.existsSync(dir) ? fs.readdirSync(dir).length : 0, 0);
  assert.equal(getTicket(t.id)!.artifacts.length, 0);
});

test("two pastes in the same second never take each other's name, and the chat's names are as they were", async () => {
  const t = createTicket({ title: "pastes" });
  const how = { prefix: "paste", mark: "t", label: "Pasted in the terminal", from: "terminal" };
  const a = await saveShots(t, [png()], how), b = await saveShots(t, [png()], how);
  assert.ok(Array.isArray(a) && Array.isArray(b));
  if (a[0].file.slice(0, 21) === b[0].file.slice(0, 21)) assert.notEqual(a[0].file, b[0].file);
  const c = await saveShots(t, [png()], { prefix: "drop", label: "Sent in the chat", from: "chat" });
  assert.ok(Array.isArray(c));
  assert.match(c[0].file, /^drop-\d{8}T\d{6}-1\.png$/, "the chat's own name: drop-<time>-1");
  assert.match(getTicket(t.id)!.artifacts.at(-1)!.label!, /^Sent in the chat \d\d:\d\d · Screenshot\.png$/);
});
