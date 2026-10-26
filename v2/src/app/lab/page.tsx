import Link from "next/link";
import { TicketMap } from "@v2/components/ticket-map";
import { StageMap } from "@v2/components/stage-map";
import { LAB_TICKETS } from "@v2/lib/lab-ticket";

// The design lab: fake tickets (never sent to Jira) for shaping the ticket map before it's
// wired to real tickets. Changes made here last only until you reload.
export default async function Lab({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { t } = await searchParams;
  const ticket = LAB_TICKETS.find((x) => x.key === t) ?? LAB_TICKETS[0];
  return (
    <div className="tc" style={{ "--dept": "#9b4dff" } as React.CSSProperties}>
      <header className="tc-head">
        <span className="tc-key">{ticket.key}</span>
        <h1>{ticket.title}</h1>
        <nav className="lab-pick" aria-label="Fake tickets">
          {LAB_TICKETS.map((x) => (
            <Link key={x.key} href={`/lab?t=${x.key}`} className={x.key === ticket.key ? "on" : ""}>
              {x.key} · {x.stations.filter((s) => s.kind === "subtask").length} sub-tasks
            </Link>
          ))}
        </nav>
        <span className="tc-fact lab-badge">Design lab · fake tickets, nothing saved</span>
      </header>
      {ticket.key === "LAB-40" || ticket.key === "LAB-41" ? <StageMap key={ticket.key} ticket={ticket} /> : <TicketMap key={ticket.key} ticket={ticket} />}
    </div>
  );
}
