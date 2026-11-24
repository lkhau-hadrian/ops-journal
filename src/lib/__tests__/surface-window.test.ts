// A seat's window read the same way whether it's a WezTerm pane or a tmux session (gh#152):
// a real, throwaway tmux session stands in, on a tmux server of its own (tmux -L mc-test-<pid>),
// so the capture and the dialog read are the real ones and Mission Control's server is never touched.
import assert from "node:assert/strict";
import { after, test } from "node:test";

process.env.OPS_TMUX_LABEL = `mc-test-win-${process.pid}`;
const { readWindow, windowDialog } = await import("../surface.ts");
const tmux = await import("../tmux.ts");
const hasTmux = !!tmux.tmuxBin();
after(() => { if (hasTmux) tmux.killServerForTests(); });

test("a tmux session's window: its dialog read through capture-pane; a session that's gone is gone, not unread", { skip: !hasTmux && "no tmux here" }, () => {
  const name = `mc-test-${process.pid}`;
  const dialog = "Bash command\\n\\n  git push\\n\\nDo you want to proceed?\\n❯ 1. Yes\\n  2. No";
  tmux.startSession({ name, cwd: "/tmp", ticket: "900", segment: "s_win", cols: 80, rows: 20, command: ["sh", "-c", `printf '${dialog}\\n'; sleep 30`] });
  let d: ReturnType<typeof windowDialog>;
  for (let i = 0; i < 20 && !d; i++) { d = windowDialog(`tmux:${name}`); if (!d) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); }
  assert.deepEqual(d, { kind: "permission", text: "Bash command · git push · Do you want to proceed?" });
  assert.deepEqual(readWindow(`tmux:mc-no-such-${process.pid}`), { gone: true });
  assert.equal(windowDialog(`tmux:mc-no-such-${process.pid}`), null, "a closed window holds no dialog");
  tmux.killSession(name);
  assert.deepEqual(readWindow(`tmux:${name}`), { gone: true }, "ended is gone");
});

test("a tmux seat on Mission Control's server is read there, not on tmux's default server", { skip: !hasTmux && "no tmux here" }, () => {
  const name = `mc-test-own-${process.pid}`;
  tmux.startSession({ name, cwd: "/tmp", ticket: "900", segment: "s_own", command: ["sh", "-c", "echo on-our-server; sleep 30"] });
  let w = readWindow(`tmux:${name}`);
  for (let i = 0; i < 20 && !(w && "screen" in w && /on-our-server/.test(w.screen)); i++) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100); w = readWindow(`tmux:${name}`); }
  assert.ok(w && "screen" in w && /on-our-server/.test(w.screen), "found on its own socket");
  tmux.killSession(name);
});
