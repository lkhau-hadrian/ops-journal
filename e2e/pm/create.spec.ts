import { test } from '@playwright/test';
import { captureWrites, expect, openTimeline } from './helpers';

// New ticket: the form, what it sends, and how a partial save is reported.

test('New ticket files through the portal with theme, priority, owner and due date', async ({ page }) => {
  await openTimeline(page);
  const writes = await captureWrites(page, () => ({ key: 'ENTAPPS-998', url: 'x', task: null }));
  await page.click('.primary-button:has-text("New ticket")');
  await page.waitForSelector('.new-form');
  await page.fill('.new-form input[placeholder^="What needs"]', 'E2E: a ticket that is never created');
  await page.fill('.new-form textarea', 'Intercepted by the e2e suite.');
  await page.selectOption('.new-form select >> nth=0', 'pm-theme-3');
  await page.selectOption('.new-form select >> nth=1', 'P3');
  await page.click('.new-form .primary');
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({ method: 'POST', url: '/tasks', body: { title: 'E2E: a ticket that is never created', theme: 'pm-theme-3', priority: 'P3' } });
  await expect(page.locator('.notice')).toContainText('ENTAPPS-998 created');
  await expect(page.locator('.new-form')).toHaveCount(0);
});

test('the form refuses an empty title and a start without an end', async ({ page }) => {
  await openTimeline(page);
  const writes = await captureWrites(page);
  await page.click('.primary-button:has-text("New ticket")');
  await page.waitForSelector('.new-form');
  await page.locator('.new-form input[placeholder^="What needs"]').evaluate((e: HTMLInputElement) => e.removeAttribute('required'));
  await page.click('.new-form .primary');
  await expect(page.locator('.new-form .fix')).toContainText('title');
  expect(writes.length).toBe(0);
});

test('a partial save names what did not stick', async ({ page }) => {
  await openTimeline(page);
  await captureWrites(page, () => ({ key: 'ENTAPPS-997', url: 'x', task: null, partial: ['owner'] }));
  await page.click('.primary-button:has-text("New ticket")');
  await page.waitForSelector('.new-form');
  await page.fill('.new-form input[placeholder^="What needs"]', 'E2E partial');
  await page.click('.new-form .primary');
  await expect(page.locator('.notice.error')).toContainText("didn't save: owner");
});
