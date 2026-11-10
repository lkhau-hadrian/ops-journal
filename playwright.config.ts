import { defineConfig } from '@playwright/test';

// End-to-end checks for the Tracker tab, copied from LITT's pm/frontend/e2e.
// Run against a dev server whose /api/pm points at LITT's fake Jira:
//   go run ./cmd/fakejira -addr 127.0.0.1:8099        (in litt/pm/backend)
//   PM_JIRA_URL=http://127.0.0.1:8099 PM_JIRA_TOKEN=fake npx next dev -p 3004
//   npx playwright test
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  reporter: 'list',
  use: {
    baseURL: process.env.PM_BASE_URL ?? 'http://localhost:3004',
    // LITT's suite runs at 1600px with the page full width; Mission Control's
    // sidebar takes 340px, so the window is wider to give the tracker the same 1600.
    viewport: { width: 1940, height: 1000 },
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
