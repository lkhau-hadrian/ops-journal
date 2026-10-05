import { notFound } from "next/navigation";
import { getTicket } from "@/lib/store";
import { TicketView } from "@/components/ticket-view";
export const dynamic = "force-dynamic";
export default async function TicketPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; const t = getTicket(id); if (!t) notFound();
  return <TicketView key={t.id} id={t.id} />;
}
