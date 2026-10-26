import path from "node:path";
import type { NextConfig } from "next";

// V2 lives in ops-journal/v2 and reuses the V1 engine one level up (src/lib, src/components/pm):
// the Jira tracker, the ~/.ops store, the session reader. The repo root is Turbopack's root so
// those imports resolve; dependencies come from the repo's node_modules.
const nextConfig: NextConfig = {
  devIndicators: false,
  turbopack: { root: path.join(__dirname, "..") },
};

export default nextConfig;
