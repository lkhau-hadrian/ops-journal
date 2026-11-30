import { notFound } from "next/navigation";
import { KeyWorkshop, hasKeyPage, keyOfParam } from "@v2/components/key-workshop";

// The link that always resolves (gh#404): /approve/<KEY> opens that key's Workshop full page for any key
// the Workshop API knows, sub-tasks and gh issues (gh%23404) included, with no board lookup.
export const dynamic = "force-dynamic";

export default async function ApproveKeyPage({ params }: { params: Promise<{ key: string }> }) {
  const key = keyOfParam((await params).key);
  if (!hasKeyPage(key)) notFound();
  return <KeyWorkshop keyRef={key} />;
}
