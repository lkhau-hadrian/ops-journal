import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // No Next.js dev-tools badge: the round "N" sat over the bottom of the sidebar and hid
  // the last ticket's number. Build and runtime errors still show in their overlay.
  devIndicators: false,
  // ops audit (gh#402) builds this app into a scratch folder, with source maps so each file's share of the bundle can be read.
  distDir: process.env.MC_DIST || ".next",
  productionBrowserSourceMaps: process.env.MC_AUDIT_MAPS === "1",
};

export default nextConfig;
