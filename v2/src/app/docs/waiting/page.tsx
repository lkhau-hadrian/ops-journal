import { DocsTab } from "@v2/components/docs-tab";

// What's waiting, across every running doc (#132): /docs/waiting.
export const dynamic = "force-dynamic";

export default function WaitingPage() {
  return <DocsTab waiting />;
}
