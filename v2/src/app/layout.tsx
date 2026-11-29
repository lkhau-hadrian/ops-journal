import type { Metadata } from "next";
import "./globals.css";
import { Nav } from "@v2/components/nav";
import { liveDepts } from "@v2/lib/depts-live";
import { BP_CSS } from "@v2/lib/blueprint";

export const metadata: Metadata = { title: "Mission Control", description: "Every ticket's life cycle, from Jira to the terminal sessions that moved it." };
export const dynamic = "force-dynamic";

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const depts = await liveDepts();
  return (
    <html lang="en">
      <body>
        {/* The blueprint look (gh#272), hoisted into <head> once: the same text a doc page inlines. */}
        <style href="mc-blueprint" precedence="default">{BP_CSS}</style>
        <Nav depts={depts} />
        <main>{children}</main>
      </body>
    </html>
  );
}
