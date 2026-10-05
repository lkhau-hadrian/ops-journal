import { listen } from "@/lib/pad";

export const dynamic = "force-dynamic";

// GET /api/pad/stream?w=<window id>
// The deck presses meant for this window, for as long as it stays open. Only the
// window in use gets them (see lib/pad.ts). A comment every 20s keeps it alive.
export function GET(req: Request) {
  const win = new URL(req.url).searchParams.get("w") || `anon-${Date.now()}`;
  const enc = new TextEncoder();
  let stop = () => {};
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      const send = (s: string) => { try { c.enqueue(enc.encode(s)); } catch { stop(); } };
      const off = listen(win, (key, id) => send(`data: ${key} ${id}\n\n`));
      const beat = setInterval(() => send(": beat\n\n"), 20000);
      stop = () => { off(); clearInterval(beat); };
      req.signal.addEventListener("abort", () => { stop(); try { c.close(); } catch {} });
      send(": open\n\n");
    },
    cancel() { stop(); },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive" } });
}
