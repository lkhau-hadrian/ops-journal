import type { Metadata } from "next";
import "./globals.css";
import { Nav } from "@v2/components/nav";

export const metadata: Metadata = { title: "Mission Control", description: "Every ticket's life cycle, from Jira to the terminal sessions that moved it." };
export const dynamic = "force-dynamic";

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>
        <Nav />
        <main>{children}</main>
      </body>
    </html>
  );
}
