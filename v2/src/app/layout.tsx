import type { Metadata } from "next";
import "./globals.css";
import { Nav } from "@v2/components/nav";
import { liveDepts } from "@v2/lib/depts-live";

export const metadata: Metadata = { title: "Mission Control", description: "Every ticket's life cycle, from Jira to the terminal sessions that moved it." };
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const depts = await liveDepts();
  return (
    <html lang="en">
      <body>
        <Nav depts={depts} />
        <main>{children}</main>
      </body>
    </html>
  );
}
