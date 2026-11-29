// Which view a ticket's page opens on (/t/<dept>/<KEY>), from its crew and the URL. Client-safe.
export type TicketView = "workshop" | "map" | "writeup" | "loop";

/** A planned ticket opens on its Workshop; any other on its Workspace, with Kick off a tab away, on the loop too (gh#311). */
export function ticketView(o: { planned: boolean; hasCrew: boolean; tab?: string; view?: string }): TicketView {
  if (o.planned) return o.view === "stages" ? "map" : "workshop";
  if (o.view === "kickoff") return "workshop";
  if (o.tab === "writeup") return "writeup";
  return o.tab === "map" || (!o.hasCrew && o.tab !== "loop") ? "map" : "loop";
}
