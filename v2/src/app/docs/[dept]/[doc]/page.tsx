import { DocsTab } from "@v2/components/docs-tab";

// One doc open in the Docs tab: /docs/<dept>/<doc>, a section by its #id.
export const dynamic = "force-dynamic";

export default async function DocPage({ params }: { params: Promise<{ dept: string; doc: string }> }) {
  const { dept, doc } = await params;
  return <DocsTab open={{ dept, doc }} />;
}
