// The app's one terminal server (term-server.ts), started the first time a page asks for it and
// kept for the life of the app's process (hot reloads included, so a token never changes under an
// open pane). The token is made here, at boot, and only ever handed to a page on this machine
// through /api/term. Server only.
import { lastActivityAt } from "./bind.ts";
import { getTicket } from "./store.ts";
import { hasSession, sessionInfo, probe } from "./tmux.ts";
import { openSurfaces } from "./surface.ts";
import { resolveTarget, type Target } from "./term-target.ts";
import { startTermServer, type TermServer } from "./term-server.ts";

const KEY = Symbol.for("mission-control.term-server");
type Slot = { server?: Promise<TermServer> };
const slot = ((globalThis as Record<symbol, Slot>)[KEY] ??= {});

/** The seat's terminal, read from Mission Control's records and tmux now. */
export function targetOf(ticket: string, segment: string): Target {
  return resolveTarget(getTicket(ticket), segment, {
    info: (name) => { const up = probe(name); return up === null ? undefined : up ? sessionInfo(name) : null; },
    wezOpen: (surface) => openSurfaces().has(surface),
    lastActive: (g) => lastActivityAt(g),
  });
}

export function termServer(): Promise<TermServer> {
  slot.server ??= startTermServer({ resolve: targetOf, alive: hasSession, port: Number(process.env.OPS_TERM_PORT) || 0 }).catch((e) => { slot.server = undefined; throw e; });
  return slot.server;
}
