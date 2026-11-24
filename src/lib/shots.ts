// Screenshots handed to a session from the app: dropped on or pasted into the chat, or into the
// live terminal (gh#162). Each is saved in the ticket's folder (~/.ops/artifacts/<ticket>) as a
// screenshot artifact, and its full path goes to Claude Code, which reads it as an image.
// Nothing is written unless every file passes (shot-rules.ts). Server only (node:fs).
import fs from "node:fs";
import path from "node:path";
import { artifactDir, logEvent, newId, now, saveTicket } from "./store.ts";
import { SHOT_TYPES, refuseShots } from "./shot-rules.ts";
import type { Ticket } from "./types.ts";

/**
 * prefix: the file's name (drop-… or paste-…); mark: before its number (the terminal's are t1, t2, so they never take the
 * name attachments.ts gives the same image read back from the transcript); label: what the artifact says ("Sent in the
 * chat"), before its time and name; from: the event's source.
 */
export async function saveShots(t: Ticket, files: File[], how: { prefix: string; mark?: string; label: string; from: string }): Promise<{ file: string; full: string }[] | string> {
  const no = refuseShots(files);
  if (no) return no;
  const dir = artifactDir(t.id), at = now(), stamp = at.replace(/[-:.]/g, "").slice(0, 15), out: { file: string; full: string }[] = [];
  for (const [i, f] of files.entries()) {
    // Two within the same second never share a name: the next number that's free.
    let n = i + 1, file = "";
    while (fs.existsSync(path.join(dir, (file = `${how.prefix}-${stamp}-${how.mark ?? ""}${n}.${SHOT_TYPES[f.type]}`)))) n++;
    const full = path.join(dir, file);
    fs.writeFileSync(full, Buffer.from(await f.arrayBuffer()));
    t.artifacts.push({ id: newId("a_"), kind: "screenshot", path: file, label: `${how.label} ${new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}${f.name ? ` · ${f.name}` : ""}`, added_at: at });
    out.push({ file, full });
  }
  saveTicket(t);
  logEvent({ ts: at, type: "artifact.add", ticket_id: t.id, data: { kind: "screenshot", count: out.length, from: how.from } });
  return out;
}
