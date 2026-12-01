import { notFound } from "next/navigation";
import { deptById } from "@v2/lib/depts";
import { DeptNowPage } from "@v2/components/now-line";

// A department's "what's running now" (gh#451): one row per epic, its health, the ticket working now
// and what's next, what waits on Lannon and its PM report's age, polled live from /api/now/<dept>.
export default async function DeptNow({ params }: { params: Promise<{ dept: string }> }) {
  const { dept } = await params;
  const d = deptById(dept);
  if (!d?.source) notFound();
  return <DeptNowPage dept={d.id} name={d.name} />;
}
