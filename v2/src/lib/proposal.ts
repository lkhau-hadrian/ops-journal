// What waits on Lannon's word as one shape (gh#193 F6b): a ticket's plan, a project's roadmap (gh#195) and an
// epic's north star (gh#326). Approve pins the revision on screen; Change sends his note. Client-safe, so the
// pin is tested (gh#404): a row's Approve posts its own key and revision, never another's.
import type { Waiting } from "../../../src/lib/approvals.ts";

export type Proposal = { kind: "plan" | "roadmap" | "northstar"; key: string; status: string; revision: number; approve: (revision: number) => Promise<unknown>; change: (note: string) => Promise<unknown> };

async function post(url: string, body: unknown) {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.error ?? `HTTP ${r.status}`);
  return b;
}

/** A ticket's plan as a proposal: its buttons post to /api/plan/<KEY> as they always have. */
export const planProposal = (key: string, p: { status: string; revision: number }): Proposal => ({
  kind: "plan", key, status: p.status, revision: p.revision,
  approve: (revision) => post(`/api/plan/${encodeURIComponent(key)}`, { action: "approve", revision }),
  change: (note) => post(`/api/plan/${encodeURIComponent(key)}`, { action: "change", note }),
});

/** An epic's roadmap as a proposal (gh#195 195-4): its buttons post to /api/roadmap/<EPIC>, which runs ops roadmap as Lannon. */
export const roadmapProposal = (epic: string, r: { status: string; revision: number }): Proposal => ({
  kind: "roadmap", key: epic, status: r.status, revision: r.revision,
  approve: (revision) => post(`/api/roadmap/${encodeURIComponent(epic)}`, { action: "approve", revision }),
  change: (note) => post(`/api/roadmap/${encodeURIComponent(epic)}`, { action: "change", note }),
});

/** An epic's north star as a proposal (gh#326): Approve v<n>, and Refuse… in place of Change… (his words drop the version). */
export const northStarProposal = (epic: string, ns: { status: string; version: number }): Proposal => ({
  kind: "northstar", key: epic, status: ns.status, revision: ns.version,
  approve: (version) => post(`/api/roadmap/${encodeURIComponent(epic)}`, { action: "northstar-approve", version }),
  change: (note) => post(`/api/roadmap/${encodeURIComponent(epic)}`, { action: "northstar-refuse", version: ns.version, note }),
});

/** The revision on its button: r<n>, or a north star's v<n>; Approve says "Approve r1". */
export const revWord = (p: Pick<Proposal, "kind" | "revision">) => `${p.kind === "northstar" ? "v" : "r"}${p.revision}`;

/** An /approve row's proposal (gh#404), pinned to the key and revision the row shows; null for a question or a PR. */
export function proposalOfRow(w: Pick<Waiting, "kind" | "key" | "status" | "revision">): Proposal | null {
  if (w.revision === null) return null;
  if (w.kind === "plan") return planProposal(w.key, { status: w.status, revision: w.revision });
  if (w.kind === "roadmap") return roadmapProposal(w.key, { status: w.status, revision: w.revision });
  if (w.kind === "northstar") return northStarProposal(w.key, { status: w.status, version: w.revision });
  return null;
}
