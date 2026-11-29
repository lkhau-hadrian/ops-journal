"use client";
// The plan's scoreboard on the ticket page's Plan tab (gh#174 piece 7): one line for the whole plan,
// then a row per step, in plan order: where it is, its PR, the Reviewer's rounds and yours, CI
// cycles, lines against the 600 budget and against the Planner's estimate, the hours it spent
// building, in review, in line for the one Reviewer and waiting on you, and how often it was
// restacked. "–" means not measured, never zero. Reads from the plan route, which it shares with
// the plan card above it (usePlan). Client component: types and pure helpers only.
import { FLAG_LABEL, hrs, n } from "@/lib/scoreboard";
import { planScoreLine, type PlanScore, type StepRow } from "@/lib/plan-score";
import type { Box } from "@/lib/plan";
import { usePlan } from "./plan-view";

const STATE: Record<string, string> = { queued: "not started", building: "building", changes: "fixing", "in review": "in review", "pr-open": "PR open", merged: "merged", closed: "closed" };

/** Lines added against the 600 budget, and against what the Planner estimated. */
function Lines({ r }: { r: StepRow }) {
  if (!r.size) return <span className="sc-dim">{r.estimate.loc ? `est ~${r.estimate.loc}` : "–"}</span>;
  return (
    <span title={`${r.size.files} files${r.size.generated ? `, ${r.size.generated} generated left out` : ""}; the budget is 600 net lines each way`}>
      <b className={r.size.over ? "sc-bad" : ""}>+{r.size.add} −{r.size.del}</b>
      {r.estimate.loc ? <em className={r.estimate.off !== null && r.estimate.off > 0 ? "sc-warn" : ""}> est ~{r.estimate.loc}{r.estimate.off !== null ? ` (${r.estimate.off > 0 ? "+" : ""}${r.estimate.off})` : ""}</em> : null}
    </span>
  );
}

export function PlanScoreboard({ ticketKey }: { ticketKey: string }) {
  const { got } = usePlan(ticketKey, 15_000);
  const s = (got as { score?: PlanScore | null } | null)?.score;
  const boxes = (got as { states?: Record<string, Box> } | null)?.states ?? {};
  if (!s) return null;
  return (
    <section className="sc" aria-label="The plan's scoreboard">
      <header className="sc-h">
        <h3>Scoreboard</h3>
        <p>{planScoreLine(s)}. From each step&apos;s loop and GitHub; “–” means not measured, not zero.</p>
      </header>
      <div className="sc-frame">
        <table className="sc-t">
          <thead>
            <tr>
              <th scope="col">Step</th><th scope="col">Where it is</th><th scope="col">PR</th>
              <th scope="col" title="The Reviewer's send-backs · your changes-requested label">Rounds<br /><span>Reviewer · you</span></th>
              <th scope="col" title="Head commits on the PR whose checks failed">CI cycles</th>
              <th scope="col">Lines<br /><span>vs the estimate</span></th>
              <th scope="col" title="Started → first done · done → first approval · approval → merge">Build · review · you</th>
              <th scope="col" title="Waiting for the one Reviewer while it was on another step">In line</th>
              <th scope="col">To merge</th>
              <th scope="col" title="Moved onto a new base as what it's built on merged or was re-approved">Restacks</th>
              <th scope="col">Flags</th>
            </tr>
          </thead>
          <tbody>
            {s.rows.map((r) => (
              <tr key={r.step} data-ink={`score:${r.step}`} className={r.notStarted ? "sc-off" : ""}>
                <th scope="row"><b>{r.step}</b> <span className="sc-title">{r.title}</span><span className="sc-key">{r.key}</span></th>
                <td><span className={`sc-st st-${(boxes[r.step]?.state ?? "waiting").replace(" ", "-")}`}>{boxes[r.step]?.word ?? STATE[r.state] ?? r.state}</span></td>
                <td>{r.pr ? <a href={r.pr.url} target="_blank" rel="noreferrer">#{r.pr.number}</a> : <span className="sc-dim">–</span>}</td>
                <td className="num">{r.notStarted ? "–" : `${r.sentBack} · ${n(r.yours)}`}</td>
                <td className="num">{n(r.ci)}</td>
                <td className="num"><Lines r={r} /></td>
                <td className="num">{hrs(r.hours.building)} · {hrs(r.hours.review)} · {hrs(r.hours.lannon)}</td>
                <td className="num">{hrs(r.inLine)}</td>
                <td className="num">{hrs(r.hours.merge)}</td>
                <td className="num">{r.restacks ? <span title={`${r.carried} of them carried the approval over (the same patches on the new base)`}>{r.restacks}{r.carried ? <em> · {r.carried} carried</em> : null}</span> : <span className="sc-dim">–</span>}</td>
                <td>{r.flags.length ? r.flags.map((f) => <span key={f} className={`sc-flag ${f === "reworked" ? "warn" : "bad"}`}>{FLAG_LABEL[f]}</span>) : <span className="sc-dim">–</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
