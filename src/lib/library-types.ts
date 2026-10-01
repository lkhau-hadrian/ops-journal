// Shapes shared by the Library page (client) and the reader (server). No imports, so a
// client component can depend on this file without pulling node:fs through the store.
export type LibraryDoc = { department: string; topic: string; date: string; slug: string; title: string; html: string; pdf: string | null; ticket_id: string | null };
export type LibraryDepartment = { name: string; topics: { name: string; docs: LibraryDoc[] }[]; count: number };
