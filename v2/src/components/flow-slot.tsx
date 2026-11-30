"use client";
// The drawer's slot on the flow map (gh#389): the first that's open of a project manager's Workshop
// (gh#195), the Director's Workshop (gh#260), a ticket's Workshop (gh#193), and the seat's live
// terminal or its chat (gh#152). The map keeps which is open; the slot draws it and hands its
// Chat, Terminal, Workshop and close back.
import type { Flow, Seat } from "@v2/lib/flow";
import { deptColor } from "@v2/lib/depts";
import { LEVEL, type Chat } from "@v2/lib/flow-ui";
import { leadDoor } from "@v2/lib/workshop-doors";
import { Conversation } from "./conversation";
import { DirectorWorkshop } from "./director-workshop";
import { PmWorkshop } from "./roadmap-gantt";
import { TerminalPane } from "./terminal";
import { Workshop } from "./workshop";

export function FlowSlot({ flow, byId, picked, chat, slot, termFor, roadmapKey, directorWs, planKey, toDoc, setRoadmapKey, setDirectorWs, setPlanKey, setSlot, setChat, onPm, setToast }: {
  flow: Flow; byId: Map<string, Seat>; picked: Seat | null; chat: Chat | null; slot: "terminal" | "chat"; termFor: boolean; roadmapKey: string | null; directorWs: boolean; planKey: string | null;
  toDoc?: (text: string, images: string[], from: string) => void; setRoadmapKey: (k: string | null) => void; setDirectorWs: (on: boolean) => void; setPlanKey: (k: string | null) => void;
  setSlot: (s: "terminal" | "chat") => void; setChat: (c: Chat | null) => void; onPm: (id: string) => void; setToast: (t: string) => void;
}) {
  // The plan under a chat (gh#174): the Planner's, or a planned ticket's task lead's, so it sits beside "Shall I begin?".
  const planOfChat = (c: Chat) => {
    const s = flow.seats.find((x) => x.chat?.segmentId === c.chat.segmentId && x.chat.ticketId === c.chat.ticketId && (x.kind === "planner" || x.kind === "manager" || x.kind === "issue" || x.kind === "builder"));
    // A Mission Control issue's chat is its Builder's (gh#248): the plan is on its task lead.
    const p = s?.plan ?? (s?.kind === "builder" ? flow.seats.find((x) => x.id === s.parent && x.issue)?.plan : undefined);
    return p ? { key: p.key, approved: p.status === "approved", onToast: setToast } : undefined;
  };
  // The slot's Workshop tab (gh#353): a task lead's plan, else its kick-off, on the loop too; an issue's chat is its Builder's.
  const workshopOfChat = (c: Chat) => {
    const s = flow.seats.find((x) => x.chat?.segmentId === c.chat.segmentId && x.chat.ticketId === c.chat.ticketId && (x.kind === "planner" || x.kind === "manager" || x.kind === "issue" || x.kind === "builder"));
    const lead = s?.kind === "builder" && !s.plan ? flow.seats.find((x) => x.id === s.parent && x.issue) : s;
    return lead ? leadDoor(lead) : null;
  };
  // The map's seat whose conversation the slot shows: its live window and state, for the terminal.
  const seatOf = (c: Chat) => flow.seats.find((x) => x.chat?.segmentId === c.chat.segmentId && x.chat.ticketId === c.chat.ticketId) ?? null;
  return roadmapKey ? <PmWorkshop key={roadmapKey} size="panel" epicKey={roadmapKey} title={picked?.kind === "project" && picked.project?.epic === roadmapKey ? picked.title : undefined} href={picked?.dept && !picked.epic ? `/t/${picked.dept}/${roadmapKey}` : undefined} color={deptColor(picked?.dept ?? null)} onChat={chat ? () => setRoadmapKey(null) : undefined} onClose={() => setRoadmapKey(null)} onTicket={(k) => { setRoadmapKey(null); setPlanKey(k); }} />
    : directorWs ? <DirectorWorkshop size="panel" seats={byId} color={deptColor("mc")} onChat={chat ? () => setDirectorWs(false) : undefined} onClose={() => setDirectorWs(false)} onTicket={(k) => { setDirectorWs(false); setPlanKey(k); }} onPm={onPm} />
    : planKey ? <WorkshopSlot ticketKey={planKey} lead={flow.seats.find((x) => x.id === `mgr:${planKey}`)} title={flow.seats.find((x) => x.issue && `gh#${x.issue.number}` === planKey)?.issue?.title} onToast={setToast} onChat={chat ? () => { setPlanKey(null); setSlot("chat"); } : undefined} onTerminal={chat && termFor ? () => { setPlanKey(null); setSlot("terminal"); } : undefined} onClose={() => setPlanKey(null)} /> : chat && (slot === "terminal" && termFor
    ? <TerminalPane key={`t-${chat.chat.segmentId}`} label={chat.title} ticketId={chat.chat.ticketId} segmentId={chat.chat.segmentId} color={deptColor(chat.dept)} seat={seatOf(chat)} onChat={() => setSlot("chat")} onClose={() => setChat(null)} onPlan={workshopOfChat(chat) ? () => setPlanKey(workshopOfChat(chat)) : undefined} />
    : <Conversation key={chat.chat.segmentId} onPlan={workshopOfChat(chat) ? () => setPlanKey(workshopOfChat(chat)) : undefined} onTerminal={termFor ? () => setSlot("terminal") : undefined} label={chat.title} ticketId={chat.chat.ticketId} segmentId={chat.chat.segmentId} station={chat.task ? `${LEVEL[chat.kind]} · ${chat.task}` : chat.title} onClose={() => setChat(null)} color={deptColor(chat.dept)} toDoc={toDoc} plan={planOfChat(chat)} seat={seatOf(chat)} />);
}

// A planned ticket's Workshop in the drawer's slot (gh#193; it replaced gh#174's plan card): the agents, steps and design, Approve and Change, and the way to the seat's chat.
function WorkshopSlot({ ticketKey, lead, title, onToast, onChat, onTerminal, onClose }: { ticketKey: string; lead?: Seat; title?: string; onToast: (t: string) => void; onChat?: () => void; onTerminal?: () => void; onClose: () => void }) {
  return <Workshop key={ticketKey} size="panel" ticketKey={ticketKey} title={lead?.ticket?.title ?? title} due={lead?.ticket?.planEnd ?? null} href={lead?.dept ? `/t/${lead.dept}/${ticketKey}` : undefined} color={deptColor(lead?.dept ?? null)} onToast={onToast} onChat={onChat} onTerminal={onTerminal} onClose={onClose} />;
}
