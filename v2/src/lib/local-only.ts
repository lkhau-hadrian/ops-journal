// The terminal's routes answer a Mission Control page on this machine only (gh#152): a request
// from another site, or by another name, is refused. Null when it may go on.
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
export function notLocal(req: Request): string | null {
  if (!LOCAL.test(req.headers.get("host") ?? "")) return "not this machine";
  const site = req.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return "not from a Mission Control page";
  return null;
}
/** A seat as the URL names it: a ticket number and a segment id. */
export const seatOk = (ticket: string, segment: string) => /^\d{1,6}$/.test(ticket) && /^s_[a-z0-9]{1,24}$/.test(segment);
