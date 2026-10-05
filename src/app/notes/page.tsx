import { NotesHub } from "@/components/notes-hub";
import { notesIndex } from "@/lib/notes-index";
export const dynamic = "force-dynamic";
export default function NotesPage() { return <NotesHub initial={notesIndex()} />; }
