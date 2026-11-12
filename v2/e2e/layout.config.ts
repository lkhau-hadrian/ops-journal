import { defineConfig } from "@playwright/test";

// The 15" MacBook check (gh#75): every V2 view at 1440, 1512 and 1920 wide. It reads a live V2
// (your ~/.ops and Jira), so start one on a spare port first, never 3010:
//   cd v2 && npx next dev -p 3075
//   npx playwright test -c v2/e2e/layout.config.ts            (SHOTS=before on main for the before set)
export default defineConfig({
  testDir: ".",
  testMatch: "layout.spec.ts",
  timeout: 90_000,
  reporter: "list",
  outputDir: "../../test-results/layout", // the repo root's test-results/, which git ignores
  workers: 2,
  use: { baseURL: process.env.MC_BASE_URL ?? "http://localhost:3075", trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
