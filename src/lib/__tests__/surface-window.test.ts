// A seat's window read the same way whether it's a WezTerm pane or a tmux session (gh#152):
// a real, throwaway tmux session stands in, so the capture and the dialog read are the real ones.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { readWindow, windowDialog } from "../surface.ts";

const env = { ...process.env, PATH: `${process.env.PATH}:/opt/homebrew/bin:/usr/local/bin` };
const hasTmux = (() => { try { execFileSync("tmux", ["-V"], { env, stdio: "ignore" }); return true; } catch { return false; } })();

test("a tmux session's window: its dialog read through capture-pane; a session that's gone is gone, not unread", { skip: !hasTmux && "no tmux here" }, (t) => {
  const name = `mc-test-${process.pid}`;
  const dialog = "Bash command\\n\\n  git push\\n\\nDo you want to proceed?\\n❯ 1. Yes\\n  2. No";
  execFileSync("tmux", ["new-session", "-d", "-s", name, "-x", "80", "-y", "20", `printf '${dialog}\\n'; sleep 30`], { env });
  t.after(() => { try { execFileSync("tmux", ["kill-session", "-t", `=${name}`], { env, stdio: "ignore" }); } catch { /* gone already */ } });
  let d: ReturnType<typeof windowDialog>;
  for (let i = 0; i < 20 && !d; i++) { d = windowDialog(`tmux:${name}`); if (!d) execFileSync("sleep", ["0.1"]); }
  assert.deepEqual(d, { kind: "permission", text: "Bash command · git push · Do you want to proceed?" });
  assert.deepEqual(readWindow(`tmux:no-such-${process.pid}`), { gone: true });
  assert.equal(windowDialog(`tmux:no-such-${process.pid}`), null, "a closed window holds no dialog");
});
