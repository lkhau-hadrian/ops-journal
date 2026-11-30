import { WorkshopLab } from "@v2/components/workshop-lab";

// The Workshop speed lab (gh#395): /lab/workshop?key=ENTAPPS-293[&size=panel], one Workshop and nothing else of the
// ticket page (no Jira read), for its commit count and its time to the agent graph.
export default async function WorkshopLabPage({ searchParams }: { searchParams: Promise<{ key?: string; size?: string }> }) {
  const { key = "ENTAPPS-293", size } = await searchParams;
  return (
    <div className="tc">
      <WorkshopLab ticketKey={key.toUpperCase()} size={size === "panel" ? "panel" : "page"} />
    </div>
  );
}
