import { expect, test } from '@playwright/test';

// The API's own guard rails, exercised directly. These are the checks that
// keep a bad request from ever reaching Jira. Every request here is one the
// API refuses, so nothing is written.

// MC: the API is Mission Control's own, local and single-user, so there is no
// Okta group to check; the group test below is replaced by a plain read.
const api = (path: string) => `${process.env.PM_BASE_URL ?? 'http://localhost:3004'}/api/pm/legal${path}`;
const admin = { 'X-Dev-Groups': 'auto_litt_admin' };

test('the board reads', async ({ request }) => {
  expect((await request.get(api('/board'), { headers: admin })).status()).toBe(200);
});

test('tickets off the board are refused everywhere', async ({ request }) => {
  const h = { ...admin, 'Content-Type': 'application/json' };
  expect((await request.put(api('/tasks/HR-1/plan'), { headers: h, data: { start: '2026-10-14', end: '2026-10-20' } })).status()).toBe(400);
  expect((await request.patch(api('/tasks/HR-1'), { headers: h, data: { status: 'done' } })).status()).toBe(400);
  expect((await request.get(api('/tasks/HR-1/detail'), { headers: admin })).status()).toBe(404);
  expect((await request.get(api('/tasks/HR-1/comments'), { headers: admin })).status()).toBe(404);
  expect((await request.delete(api('/tasks/HR-1'), { headers: admin })).status()).toBe(404);
});

test('bad input is refused before Jira is called', async ({ request }) => {
  const h = { ...admin, 'Content-Type': 'application/json' };
  const key = 'ENTAPPS-99';
  // end before start
  expect((await request.put(api(`/tasks/${key}/plan`), { headers: h, data: { start: '2026-10-30', end: '2026-10-14' } })).status()).toBe(400);
  // not a date
  expect((await request.put(api(`/tasks/${key}/plan`), { headers: h, data: { start: 'soon', end: '2026-10-14' } })).status()).toBe(400);
  // unknown status
  expect((await request.patch(api(`/tasks/${key}`), { headers: h, data: { status: 'blocked' } })).status()).toBe(400);
  // unknown theme
  expect((await request.put(api(`/tasks/${key}/theme`), { headers: h, data: { theme: 'pm-theme-99' } })).status()).toBe(400);
  // blank sub-task title
  expect((await request.post(api(`/tasks/${key}/children`), { headers: h, data: { title: '   ' } })).status()).toBe(400);
  // blank comment
  expect((await request.post(api(`/tasks/${key}/comments`), { headers: h, data: { body: '  ' } })).status()).toBe(400);
  // form post where JSON is required (CSRF guard)
  expect((await request.put(api(`/tasks/${key}/plan`), { headers: { ...admin, 'Content-Type': 'text/plain' }, data: '{"start":"2026-10-14","end":"2026-10-20"}' })).status()).toBe(415);
});

test('the people list is the EntApps team without the App Council', async ({ request }) => {
  const res = await request.get(api('/people'), { headers: admin });
  expect(res.status()).toBe(200);
  const names = ((await res.json()).people as { display: string }[]).map((p) => p.display);
  expect(names.length).toBeGreaterThanOrEqual(4);
  expect(names.length).toBeLessThanOrEqual(12);
  for (const excluded of ['Monica Callas', 'Kris Evans', 'Joseph Cox', 'Basil Siddiqui']) expect(names).not.toContain(excluded);
});

test('the board says which planned dates Jira will accept', async ({ request }) => {
  const b = await (await request.get(api('/board'), { headers: admin })).json();
  expect(b.canPlan).toEqual({ start: expect.any(Boolean), end: expect.any(Boolean) });
  expect(b.canCreate).toBe(true);
  expect(b.themes.map((t: { id: string }) => t.id)).toEqual(['pm-theme-1', 'pm-theme-2', 'pm-theme-3', 'pm-theme-4', 'pm-theme-5', 'pm-theme-6', 'pm-theme-7', 'pm-theme-8']);
  for (const t of b.tasks) expect(t.theme).toMatch(/^pm-theme-[1-8]$/); // no unthemed bucket
});
