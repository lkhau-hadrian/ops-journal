// Auto mode's gate, wired (gh#193 193-7): every ping a planned ticket's loop, plan and their beats
// raise passes through here before it reaches Needs you. With auto mode on (the switch, on an approved
// plan, never a Mission Control issue) a ping §8.1 holds goes to the crew file's `held` list for the
// Workshop instead; everything else, and everything when it's off, goes on exactly as before. This
// file only routes pings: it approves nothing, merges nothing, opens nothing. Server only.
import { autoGate, pingCase, type HeldPing, type RaisedPing } from "./auto.ts";
import { readCrew, saveCrew } from "./crew.ts";
import { readPlanFile } from "./plan-store.ts";

/** Through the gate: `send` (the real ping) as today, or kept on the crew file; says which. `mustAsk` when the caller knows the question's flag. */
export function gatePing<P extends RaisedPing>(key: string, p: P, send: (p: P) => void, o: { mustAsk?: boolean; at?: string } = {}): "ping" | "workshop" {
  const c = readCrew(key);
  const way = autoGate(c, readPlanFile(key), pingCase(p, o.mustAsk));
  if (way === "ping") { send(p); return way; }
  const held: HeldPing = { at: o.at ?? new Date().toISOString(), case: pingCase(p, o.mustAsk), kind: p.kind, title: p.title, ...(p.body ? { body: p.body.slice(0, 600) } : {}), ...(p.subtask ? { subtask: p.subtask } : {}) };
  c.held = [...(c.held ?? []), held].slice(-50);
  saveCrew(c);
  return way;
}
