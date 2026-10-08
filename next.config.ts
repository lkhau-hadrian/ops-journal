import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // No Next.js dev-tools badge: the round "N" sat over the bottom of the sidebar and hid
  // the last ticket's number. Build and runtime errors still show in their overlay.
  devIndicators: false,
};

export default nextConfig;
