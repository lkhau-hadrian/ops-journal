"use client";
// The one bar across V2: brand, a tab per department, and the version. The departments are
// the board's (read by the layout): a ticket tagged for a new department gives it a tab.
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Dept } from "@v2/lib/depts";
import { Bell } from "./bell";

export function Nav({ depts }: { depts: Dept[] }) {
  const path = usePathname();
  const on = (id: string) => (id === "legal" ? path === "/" || path.startsWith("/d/legal") || path.startsWith("/t/legal") : path.startsWith(`/d/${id}`) || path.startsWith(`/t/${id}`));
  return (
    <header className="v2-nav">
      <Link href="/" className="v2-brand"><span className="v2-mark">MC</span>Mission Control <small>V2</small></Link>
      <nav aria-label="Departments">
        {depts.map((d) => (d.source ? (
          <Link key={d.id} href={d.id === "legal" ? "/" : `/d/${d.id}`} className={`v2-tab${on(d.id) ? " on" : ""}`} style={{ "--dept": d.color } as React.CSSProperties}>
            <i />{d.name}
          </Link>
        ) : (
          <span key={d.id} className="v2-tab soon" title="Coming next" style={{ "--dept": d.color } as React.CSSProperties}><i />{d.name}<em>soon</em></span>
        )))}
      </nav>
      <Link href="/flow" className={`v2-org${path.startsWith("/flow") ? " on" : ""}`}>Flow map</Link>
      <Link href="/org" className={`v2-org v2-org-2${path.startsWith("/org") ? " on" : ""}`}>Control room</Link>
      <Bell />
    </header>
  );
}
