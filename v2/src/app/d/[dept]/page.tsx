import { notFound, redirect } from "next/navigation";
import { DeptBoard } from "@v2/components/board";
import { deptById } from "@v2/lib/depts";

export default async function DeptPage({ params }: { params: Promise<{ dept: string }> }) {
  const { dept } = await params;
  const d = deptById(dept);
  if (!d?.source) notFound();
  if (d.id === "legal") redirect("/");
  return <DeptBoard dept={d.id} source={d.source} />;
}
