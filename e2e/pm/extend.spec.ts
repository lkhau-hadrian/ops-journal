import { test } from '@playwright/test';
import { captureWrites, dayWidth, drag, expect, openTimeline, row } from './helpers';

// MC: a late bar gets a grip at the end of its fill, so it can be given more time.

test('a late bar shows an extend grip; dragging it saves a later due date', async ({ page }) => {
  await openTimeline(page);
  const writes = await captureWrites(page, () => ({ saved: ['start', 'end'] }));
  const r = row(page, 'ENTAPPS-77');
  const grip = r.track.locator('.extend');
  await expect(grip).toBeVisible();
  await page.screenshot({ path: '/tmp/extend-before.png', clip: { ...(await r.track.boundingBox())!, x: 0, width: 1940 } });
  const day = await dayWidth(page, 'ENTAPPS-77');
  await drag(page, (await grip.boundingBox())!, day * 5);
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].url).toBe('/tasks/ENTAPPS-77/plan');
  const today = new Date(); const want = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate() + 5)).toISOString().slice(0, 10);
  expect((writes[0].body as { end: string }).end).toBe(want);
  await expect(page.locator('.notice')).toContainText('saved to Jira');
});

test('a click on the grip gives one more week', async ({ page }) => {
  await openTimeline(page);
  const writes = await captureWrites(page, () => ({ saved: ['start', 'end'] }));
  await row(page, 'ENTAPPS-67').track.locator('.extend').click();
  await expect.poll(() => writes.length).toBe(1);
  const today = new Date(); const want = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate() + 7)).toISOString().slice(0, 10);
  expect((writes[0].body as { end: string }).end).toBe(want);
});

test('a bar on time has no grip', async ({ page }) => {
  await openTimeline(page);
  await expect(row(page, 'ENTAPPS-99').track.locator('.extend')).toHaveCount(0);
});
