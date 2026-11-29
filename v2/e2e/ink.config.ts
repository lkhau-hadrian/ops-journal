import { defineConfig } from "@playwright/test";

// The ink checks, pen first (gh#215) and at every size (gh#218: ink.spec.ts), against a V2 preview on a spare port whose
// OPS_DOCS is a copy (it draws and erases a mark), never the live app on 3010:
//   MC_PORT=3115 OPS_APP_DIR=/tmp/ink/app OPS_HOME=/tmp/ink/ops OPS_DOCS=/tmp/ink/ops/docs node src/cli/app-serve.ts
//   MC_BASE_URL=http://127.0.0.1:3115 npx playwright test -c v2/e2e/ink.config.ts
export default defineConfig({
  testDir: ".",
  testMatch: ["ink-pen.spec.ts", "ink.spec.ts"],
  timeout: 90_000,
  reporter: "list",
  outputDir: "../../test-results/ink",
  workers: 1,
  use: { baseURL: process.env.MC_BASE_URL ?? "http://127.0.0.1:3115", trace: "retain-on-failure", viewport: { width: 1512, height: 982 } },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
