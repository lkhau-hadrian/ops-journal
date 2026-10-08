import { BoardView } from "@/components/board-view";
export const dynamic = "force-dynamic";
// The first Today page: tickets by state, closed today, the day's journal. Kept here
// while Today v2 settles in; not in the sidebar nav.
export default function Board() { return <BoardView />; }
