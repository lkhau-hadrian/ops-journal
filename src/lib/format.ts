import type { Segment, Ticket, Usage } from "./types.ts";

export const fmtInt = (n: number) => n.toLocaleString("en-US");
export const fmtK = (n: number) => (n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "k" : String(n));
export function fmtDur(ms: number) {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return `${h}h ${String(m % 60).padStart(2, "0")}m`;
}
export const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
export const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export function segDuration(s: Segment, nowMs = Date.now()) {
  return (s.ended_at ? +new Date(s.ended_at) : nowMs) - +new Date(s.started_at);
}
export function sumUsage(segs: Segment[]): Usage {
  const u: Usage = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, turns: 0, tool_calls: {}, by_model: {} };
  for (const s of segs) {
    if (!s.usage) continue;
    u.input_tokens += s.usage.input_tokens; u.output_tokens += s.usage.output_tokens;
    u.cache_creation_input_tokens += s.usage.cache_creation_input_tokens; u.cache_read_input_tokens += s.usage.cache_read_input_tokens; u.turns += s.usage.turns;
    for (const [k, v] of Object.entries(s.usage.tool_calls)) u.tool_calls[k] = (u.tool_calls[k] ?? 0) + v;
  }
  return u;
}
// "Weighted" tokens: a single comparable number across segments. Cache reads
// are ~10% of a fresh input token, cache writes ~125%. Formula shown in UI.
export const weighted = (u: Usage | Partial<Usage>) =>
  Math.round((u.input_tokens ?? 0) + (u.output_tokens ?? 0) * 5 + (u.cache_creation_input_tokens ?? 0) * 1.25 + (u.cache_read_input_tokens ?? 0) * 0.1);
export const ticketDuration = (t: Ticket) => t.segments.reduce((a, s) => a + segDuration(s), 0);
export const isRunning = (t: Ticket) => t.segments.some((s) => s.ended_at === null);
