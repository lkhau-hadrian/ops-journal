import type { Metadata } from "next";
import "./globals.css";
import { listProjects, listTickets } from "@/lib/store";
import { OpsProvider } from "@/components/ops-provider";
import { Sidebar } from "@/components/sidebar";
import { Pad } from "@/components/pad";

export const metadata: Metadata = { title: "Mission Control", description: "Terminal sessions, tickets, and the journal that writes itself." };
export const dynamic = "force-dynamic";

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const initial = { projects: listProjects(), tickets: listTickets(), now: new Date().toISOString() };
  return (
    <html lang="en">
      <body className="h-screen overflow-hidden">
        <OpsProvider initial={initial}>
          <Pad />
          <div className="flex h-screen">
            <Sidebar />
            <main className="flex min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden">{children}</main>
          </div>
        </OpsProvider>
      </body>
    </html>
  );
}
