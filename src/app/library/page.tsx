import { LibraryView } from "@/components/library-view";
import { LIBRARY_ROOT, readLibrary } from "@/lib/library";
export const dynamic = "force-dynamic";
export default function LibraryPage() { return <LibraryView initial={readLibrary()} root={LIBRARY_ROOT} />; }
