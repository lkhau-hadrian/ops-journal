import { FlowMap } from "@v2/components/flow-map";

// The flow map: the whole org on one plane, and every message travelling between seats.
export const dynamic = "force-dynamic";

export default function FlowPage() {
  return <FlowMap />;
}
