import { notFound } from "next/navigation";
import { getTicket } from "@/lib/store";
import { NotesView } from "@/components/notes-view";
export const dynamic = "force-dynamic";
export default async function NotesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params; const t = getTicket(id); if (!t) notFound();
  return <NotesView key={t.id} id={t.id} />;
}
