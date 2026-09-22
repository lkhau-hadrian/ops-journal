// Pasted screenshots. A prompt that carried an image shows up in the transcript
// as a base64 block, and the macOS temp file it came from is gone within
// minutes. So the image is copied once into the ticket's artifact folder under a
// name derived from the turn timestamp (idempotent), recorded as a screenshot
// artifact, and served back through /api/artifact. Server-only (node:fs).
import fs from "node:fs";
import path from "node:path";
import { transcriptTurns, type Turn } from "./harvest.ts";
import { artifactDir, newId, now, saveTicket, logEvent } from "./store.ts";
import type { Segment, Ticket } from "./types.ts";

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };

function fileFor(ts: string, n: number, media: string) {
  return `paste-${ts.replace(/[-:.]/g, "").slice(0, 15)}-${n}.${EXT[media] ?? "png"}`;
}

// Write any pasted images in these turns to disk, register them as artifacts,
// and return the turns with `images` (file names) in place of `attachments`.
export function attachImages(t: Ticket, turns: Turn[]): Turn[] {
  let changed = false;
  const dir = artifactDir(t.id);
  const out = turns.map((turn) => {
    if (!turn.attachments?.length) { const { attachments: _a, ...rest } = turn; void _a; return rest; }
    const images: string[] = [];
    turn.attachments.forEach((img, i) => {
      const file = fileFor(turn.ts, i + 1, img.media);
      const fp = path.join(dir, file);
      if (!fs.existsSync(fp)) fs.writeFileSync(fp, Buffer.from(img.data, "base64"));
      if (!t.artifacts.some((a) => a.path === file)) {
        const label = `Pasted in conversation ${new Date(turn.ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
        t.artifacts.push({ id: newId("a_"), kind: "screenshot", path: file, label, added_at: turn.ts });
        logEvent({ ts: now(), type: "artifact.add", ticket_id: t.id, data: { kind: "screenshot", label, from: "transcript" } });
        changed = true;
      }
      images.push(file);
    });
    const { attachments: _a, ...rest } = turn; void _a;
    return { ...rest, images };
  });
  if (changed) saveTicket(t);
  return out;
}

// For the heartbeat and stop: save pasted images from a segment without needing the view to be open.
export function savePastedImages(t: Ticket, seg: Segment): number {
  if (!seg.session_ref || !fs.existsSync(seg.session_ref)) return 0;
  const before = t.artifacts.length;
  attachImages(t, transcriptTurns(seg.session_ref, seg.started_at, seg.ended_at));
  return t.artifacts.length - before;
}
