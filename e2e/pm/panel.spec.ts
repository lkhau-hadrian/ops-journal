import { test } from '@playwright/test';
import { captureWrites, expect, keyIn, openTimeline, row } from './helpers';

// The side panel: tabs, status/owner/dates, requirements, files, comments, delete.

async function openPanel(page: import('@playwright/test').Page, key: string) {
  await row(page, key).lbl.click();
  await page.waitForSelector('.detail .tabs-bar');
}

test('the panel has five tabs with live counts and remembers the last one per ticket', async ({ page }) => {
  await openTimeline(page);
  await openPanel(page, 'ENTAPPS-99');
  const tabs = page.locator('.tabs-bar button');
  await expect(tabs).toHaveCount(5); // MC: a fifth tab, Sessions
  await expect(tabs.nth(1)).toContainText(/Requirements · \d+\/\d+/);
  await expect(tabs.nth(2)).toContainText(/Files · \d+/);
  await expect(tabs.nth(3)).toContainText(/Comments · \d+/);
  await tabs.nth(3).click();
  await page.keyboard.press('Escape');
  await openPanel(page, 'ENTAPPS-99');
  await expect(page.locator('.tabs-bar button[aria-selected=true]')).toContainText('Comments');
});

test('Escape closes an open menu first, then the panel', async ({ page }) => {
  await openTimeline(page);
  await openPanel(page, 'ENTAPPS-99');
  await page.click('.tabs-bar button:has-text("Requirements")');
  await page.waitForSelector('.kids-list li');
  await page.locator('.kids-list li').first().hover();
  await page.locator('.kids-list li').first().locator('.more').click();
  await expect(page.locator('.menu [role=menu]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.menu [role=menu]')).toHaveCount(0);
  await expect(page.locator('.detail')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.detail')).toHaveCount(0);
});

test('Start work moves a To Do ticket to In Progress with its due date', async ({ page }) => {
  await openTimeline(page);
  const writes = await captureWrites(page, () => ({ task: null, plan: { saved: ['start', 'end'] } }));
  const key = await keyIn(page, 'todo');
  test.skip(!key, 'no Not started ticket on this board');
  await openPanel(page, key!);
  await page.click('.detail .primary.wide:not(.done):not(.todo)');
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({ method: 'PATCH', url: `/tasks/${key}`, body: { status: 'inprogress' } });
  await expect(page.locator('.detail .pill')).toContainText('In progress');
});

test('Back to not started returns an in-progress ticket to To Do and keeps its plan', async ({ page }) => {
  await openTimeline(page);
  const writes = await captureWrites(page, () => ({ task: null, plan: null }));
  const key = await keyIn(page, 'inprogress');
  test.skip(!key, 'no In progress ticket on this board');
  await openPanel(page, key!);
  await page.click('.detail .primary.wide.todo');
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({ method: 'PATCH', url: `/tasks/${key}`, body: { status: 'todo', end: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) } });
  await expect(page.locator('.detail .pill')).toContainText('Not started');
  await expect(page.locator('.detail .primary.wide:not(.done):not(.todo)')).toContainText('Start work');
});

test('Reopen puts a finished ticket back in progress with a week to finish', async ({ page }) => {
  await openTimeline(page);
  const writes = await captureWrites(page, () => ({ task: null, plan: null }));
  const key = await keyIn(page, 'done');
  test.skip(!key, 'no Done ticket on this board');
  await openPanel(page, key!);
  await page.click('.detail .primary.wide:has-text("Reopen")');
  await expect.poll(() => writes.length).toBe(1);
  const inWeek = new Date(); inWeek.setDate(inWeek.getDate() + 7);
  const iso = `${inWeek.getFullYear()}-${String(inWeek.getMonth() + 1).padStart(2, '0')}-${String(inWeek.getDate()).padStart(2, '0')}`;
  expect(writes[0].body).toMatchObject({ status: 'inprogress', end: iso });
  await expect(page.locator('.detail .pill')).toContainText('In progress');
});

test('Mark done finishes today and says how early', async ({ page }) => {
  await openTimeline(page);
  const writes = await captureWrites(page, () => ({ task: null, plan: null }));
  await openPanel(page, 'ENTAPPS-77');
  const btn = page.locator('.detail .primary.wide.done');
  await expect(btn).toContainText('Mark done');
  await btn.click();
  await expect.poll(() => writes.length).toBe(1);
  const today = new Date(); const iso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  expect(writes[0].body).toMatchObject({ status: 'done', end: iso });
  await expect(page.locator('.notice')).toContainText('marked done');
});

test('the owner picker lists the EntApps team, searches, and saves', async ({ page }) => {
  await openTimeline(page);
  const writes = await captureWrites(page, () => ({ task: null, plan: null }));
  await openPanel(page, 'ENTAPPS-99');
  await page.click('.person .chip');
  // the team list loads once per page; wait for it to be in the popup rather than on the wire
  await expect.poll(() => page.locator('.person .pop li').count()).toBeGreaterThanOrEqual(4);
  const names = await page.locator('.person .pop li').allTextContents();
  expect(names.length).toBeGreaterThanOrEqual(4);
  expect(names.length).toBeLessThanOrEqual(12); // the team, not the whole company
  expect(names.join(' ')).not.toContain('dev@hadrian.co');
  await page.fill('.person .pop input', 'gre');
  await expect(page.locator('.person .pop li')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].body).toMatchObject({ owner: 'greg.harezlak@hadrian.co' });
  await expect(page.locator('.person .chip')).toContainText('Greg Harezlak');
});

test('requirements: add, tick, flip kind, rename inline, menu closes on outside click', async ({ page }) => {
  await openTimeline(page);
  const writes = await captureWrites(page, (r) => {
    const u = r.request().url();
    if (u.endsWith('/children') && r.request().method() === 'POST') return { key: 'ENTAPPS-999', url: 'x', title: 'Christen confirms wording', status: 'To Do', statusCategory: 'todo', requirement: true, owner: '', files: 0 };
    return { ok: true, task: null, plan: null };
  });
  await openPanel(page, 'ENTAPPS-99');
  await page.click('.tabs-bar button:has-text("Requirements")');
  await page.waitForSelector('.add-kid');
  // add a requirement
  await page.click('.add-kid .kind button:has-text("Requirement")');
  await page.fill('.add-kid textarea', 'Christen confirms wording');
  await page.keyboard.press('Enter');
  await expect(page.locator('.kids-list li', { hasText: 'Christen confirms wording' })).toHaveCount(1);
  expect(writes.at(-1)).toMatchObject({ method: 'POST', url: '/tasks/ENTAPPS-99/children', body: { requirement: true } });
  // tick the first existing row
  const first = page.locator('.kids-list li').first();
  const key = (await first.locator('.menu .more').getAttribute('aria-label'))!.match(/ENTAPPS-\d+/)![0];
  const wasChecked = await first.locator('input[type=checkbox]').isChecked();
  await first.locator('input[type=checkbox]').click();
  await expect.poll(() => writes.filter((w) => w.url === `/tasks/${key}`).length).toBe(1);
  expect(writes.find((w) => w.url === `/tasks/${key}`)!.body).toMatchObject({ status: wasChecked ? 'todo' : 'done' });
  // rename inline
  await first.locator('.t').click();
  await page.fill('.kids-list .edit', 'Renamed by e2e');
  await page.keyboard.press('Enter');
  await expect(first.locator('.t')).toHaveText('Renamed by e2e');
  expect(writes.at(-1)).toMatchObject({ method: 'PATCH', url: `/children/${key}`, body: { title: 'Renamed by e2e' } });
  // menu: flip kind, then outside click closes
  await first.hover(); await first.locator('.more').click();
  await page.click('.menu [role=menuitem]:has-text("Make it a")');
  expect(writes.at(-1)).toMatchObject({ method: 'PATCH', url: `/children/${key}` });
  await first.hover(); await first.locator('.more').click();
  await expect(page.locator('.menu [role=menu]')).toHaveCount(1);
  await page.mouse.click(1000, 60);
  await expect(page.locator('.menu [role=menu]')).toHaveCount(0);
});

test('files: the list comes from Jira and a dropped file uploads to the ticket', async ({ page }) => {
  await openTimeline(page);
  const writes = await captureWrites(page, () => ({ id: '9', name: 'e2e.txt', size: 5, mime: 'text/plain', by: 'E2E', created: new Date().toISOString(), download: '#' }));
  await openPanel(page, 'ENTAPPS-82');
  await page.click('.tabs-bar button:has-text("Files")');
  await expect(page.locator('.files li').first()).toContainText('.docx'); // Christen's spec, real
  await page.setInputFiles('.drop input[type=file]', { name: 'e2e.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(page.locator('.files li', { hasText: 'e2e.txt' })).toHaveCount(1);
  expect(writes.at(-1)).toMatchObject({ method: 'POST', url: '/tasks/ENTAPPS-82/files' });
});

test('files: a Word attachment opens in place as readable text, expands to full view, and Escape only closes the reader', async ({ page }) => {
  await openTimeline(page);
  await openPanel(page, 'ENTAPPS-82');
  await page.click('.tabs-bar button:has-text("Files")');
  const name = page.locator('.files .file-name').first();
  await expect(name).toContainText('.docx');
  await name.click();
  await expect(page.locator('.preview .doc')).toContainText(/NDA Tracker/i, { timeout: 20_000 });
  expect(await page.locator('.preview .doc script').count()).toBe(0);
  await page.click('.preview-bar button:has-text("Expand")');
  await expect(page.locator('.preview.full')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.preview.full')).toHaveCount(0);
  await expect(page.locator('.detail')).toHaveCount(1);
  // the download icon still fetches as an attachment
  const href = await page.locator('.files .dl').first().getAttribute('href');
  const res = await page.request.get(href!, { headers: { 'X-Dev-Groups': 'auto_litt_admin' } });
  expect(res.headers()['content-disposition']).toMatch(/^attachment/);
  const inline = await page.request.get(`${href}?view=1`, { headers: { 'X-Dev-Groups': 'auto_litt_admin' } });
  expect(inline.headers()['content-disposition']).toMatch(/^inline/);
});

test('comments: Jira\'s thread shows, HTML is sanitised, and a reply posts', async ({ page }) => {
  await openTimeline(page);
  const writes = await captureWrites(page, () => ({ id: 'x', author: 'E2E', email: '', html: '<p>reply <script>alert(1)</script></p>', text: '', created: new Date().toISOString(), updated: new Date().toISOString(), edited: false }));
  await openPanel(page, 'ENTAPPS-82');
  await page.click('.tabs-bar button:has-text("Comments")');
  await expect(page.locator('.thread li').first()).toBeVisible(); // real comments exist on 82
  await page.fill('.reply textarea', 'e2e reply');
  await page.click('.reply .primary');
  await expect(page.locator('.thread li', { hasText: 'reply' }).last()).toBeVisible();
  expect(await page.locator('.rich script').count()).toBe(0);
  expect(writes.at(-1)).toMatchObject({ method: 'POST', url: '/tasks/ENTAPPS-82/comments', body: { body: 'e2e reply' } });
});

test('Delete is in the header on every tab, confirms, and removes the row the instant Jira agrees', async ({ page }) => {
  await openTimeline(page);
  const writes = await captureWrites(page);
  let dialog = ''; page.on('dialog', (d) => { dialog = d.message(); d.accept(); });
  const before = await page.locator('.g .lbl').count();
  await openPanel(page, 'ENTAPPS-81');
  await page.click('.tabs-bar button:has-text("Files")');
  await expect(page.locator('.detail .delete-btn')).toBeVisible();
  const t0 = Date.now();
  await page.click('.detail .delete-btn');
  await expect(page.locator('.g .lbl')).toHaveCount(before - 1);
  expect(Date.now() - t0).toBeLessThan(1500);
  expect(dialog).toContain('ENTAPPS-81');
  expect(dialog).toContain("can't be undone");
  expect(writes.at(-1)).toMatchObject({ method: 'DELETE', url: '/tasks/ENTAPPS-81' });
  await expect(page.locator('.detail')).toHaveCount(0);
  await expect(page.locator('.notice')).toContainText('deleted from Jira');
});

test('a refused delete keeps the row and says why', async ({ page }) => {
  await openTimeline(page);
  await page.route('**/api/pm/legal/tasks/ENTAPPS-81', (r) => r.request().method() === 'DELETE'
    ? r.fulfill({ status: 502, contentType: 'application/json', body: '{"error":"Jira didn\'t delete the ticket"}' })
    : r.continue());
  page.on('dialog', (d) => d.accept());
  const before = await page.locator('.g .lbl').count();
  await openPanel(page, 'ENTAPPS-81');
  await page.click('.detail .delete-btn');
  await expect(page.locator('.notice.error')).toContainText("Jira didn't delete");
  await expect(page.locator('.g .lbl')).toHaveCount(before);
});
