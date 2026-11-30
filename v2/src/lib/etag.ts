// A JSON answer with its content hash (gh#395): an ETag on every answer, and a 304 with no body when the caller
// already has it (If-None-Match). A poller that sends back the last ETag (cached-poll.ts) gets nothing to parse and
// nothing to draw while nothing changed. The Workshop's route first; the map's next. Server only.
import crypto from "node:crypto";

/** The hash a body is answered under: quoted, as an ETag is. */
export const etagOf = (text: string) => `"${crypto.createHash("sha1").update(text).digest("base64url").slice(0, 22)}"`;

/** Whether an If-None-Match header names this ETag (a list, a weak W/ one, or *). */
export function matches(header: string | null, tag: string): boolean {
  if (!header) return false;
  return header.split(",").map((t) => t.trim().replace(/^W\//, "")).some((t) => t === tag || t === "*");
}

/** `body` as JSON under its ETag: a 304 with no body when the request already has it. */
export function jsonOr304(req: Request, body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  const text = JSON.stringify(body), tag = etagOf(text);
  const headers = { "Cache-Control": "no-store", ETag: tag, ...init.headers };
  if (matches(req.headers.get("if-none-match"), tag)) return new Response(null, { status: 304, headers });
  return new Response(text, { status: init.status ?? 200, headers: { ...headers, "Content-Type": "application/json" } });
}
