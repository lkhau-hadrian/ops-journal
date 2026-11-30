import path from "node:path";
import type { NextConfig } from "next";

// V2 lives in ops-journal/v2 and reuses the V1 engine one level up (src/lib, src/components/pm):
// the Jira tracker, the ~/.ops store, the session reader. The repo root is Turbopack's root so
// those imports resolve; dependencies come from the repo's node_modules.
// The app on :3010 is a production build (gh#189): each version builds into .releases/<id>
// (MC_DIST, set by src/lib/app-release.ts) beside the one serving; `next dev` keeps .next.
const nextConfig: NextConfig = {
  devIndicators: false,
  distDir: process.env.MC_DIST || ".next",
  turbopack: { root: path.join(__dirname, "..") },
  // The live terminal's server (gh#152) runs node-pty and ws in the app's own process: loaded as-is from node_modules.
  serverExternalPackages: ["node-pty", "ws"],
  // React's Profiler in a production build, for the Workshop speed lab's commit count (gh#395); off unless asked.
  reactProductionProfiling: process.env.REACT_PROFILE === "1",
  // ops audit (gh#402): source maps in its scratch build only, so each file's share of the bundle can be read.
  productionBrowserSourceMaps: process.env.MC_AUDIT_MAPS === "1",
};

export default nextConfig;
