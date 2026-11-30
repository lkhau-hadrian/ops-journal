import { NextResponse, type NextRequest } from "next/server";
import { recordHit } from "@/lib/usage";

// The route hit counter (gh#402): each request is a line in ~/.ops/usage, queued, never waited on, and the request
// goes on as it came. A production build only (the app on :3010; ops perf's scratch build writes its scratch home),
// never `next dev`; OPS_USAGE=0 turns it off.
const ON = process.env.NODE_ENV === "production" && process.env.OPS_USAGE !== "0";

export function proxy(req: NextRequest) {
  if (ON) recordHit(req.method, req.nextUrl.pathname, { ua: req.headers.get("user-agent"), rsc: req.headers.get("rsc"), prefetch: req.headers.get("next-router-prefetch") });
  return NextResponse.next();
}

// Not the build's own files. Only requests with no body or one under 1 MB: a proxy buffers the body it sees
// (10 MB at most), so a large upload skips the proxy and streams to its route as before. Literals: Next reads them at build.
export const config = {
  matcher: [
    { source: "/((?!_next/static|_next/image|favicon.ico).*)", missing: [{ type: "header", key: "content-length" }, { type: "header", key: "transfer-encoding" }] },
    { source: "/((?!_next/static|_next/image|favicon.ico).*)", has: [{ type: "header", key: "content-length", value: "\\d{1,6}" }] },
  ],
};
