import { test } from '@playwright/test';
import { captureWrites, dayWidth, drag, expect, openTimeline, row, todayX } from './helpers';

// The board: what loads, how it's shaped, and the frame around today.

test('the board loads live from Jira with all eight themes', async ({ page }) => {
  await openTimeline(page);
  const bands = await page.locator('.g .grp').allInnerTexts();
  expect(bands.length).toBe(8);
  expect(bands[0]).toContain('NDA LIFECYCLE');
  expect(bands[6]).toContain('GENERAL');
  expect(bands[7]).toContain('FUTURE PROJECTS');
  expect(page.locator('.g .grp', { hasText: /not yet on the roadmap/i })).toHaveCount(0);
  await expect(page.locator('.sync-state')).toContainText('Synced with Jira');
});

test('metric cards agree with the rows', async ({ page }) => {
  await openTimeline(page);
  const open = (await page.locator('.g .lbl').count()) - (await page.locator('.g .actual.done').count());
  const n = async (c: string) => Number((await page.locator(`.metric-card.${c} strong`).textContent())!.trim());
  expect((await n('todo')) + (await n('started'))).toBe(open);
  // the four cards wear the four bar colours, in legend order
  expect(await page.locator('.metric-card').evaluateAll((els) => els.map((e) => [...e.classList].find((c) => c !== 'metric-card')))).toEqual(['todo', 'started', 'done', 'late']);
});

test('the frame is a fixed four weeks opening a week back, fits without sideways scroll, and today ends its column', async ({ page }) => {
  await openTimeline(page);
  await expect(page.locator('.g .weeks span')).toHaveCount(28);
  const first = (await page.locator('.g .weeks span b').allTextContents()).find(Boolean)!;
  const weekAgo = new Date(); weekAgo.setDate(weekAgo.getDate() - 7);
  expect(first).toBe(`${weekAgo.getDate()} ${weekAgo.toLocaleString('en-GB', { month: 'short' })}`);
  const fits = await page.locator('.gantt').evaluate((g) => g.scrollWidth <= g.clientWidth);
  expect(fits).toBe(true);
  // a legend explains the bars, no status dots on the labels
  await expect(page.locator('.legend li')).toHaveCount(6); // MC: LITT's five plus "Work sessions"
  await expect(page.locator('.g .lbl .dot')).toHaveCount(0);
  // the now line sits on a column boundary, not inside a column
  const key = (await page.locator('.g .lbl small').first().textContent())!.match(/ENTAPPS-\d+/)![0];
  const lineX = await todayX(page, key);
  const cols = await row(page, key).track.locator('i').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().x));
  expect(cols.some((x) => Math.abs(x - lineX) < 2)).toBe(true);
});

test('a finished bar ends on or before the now line and has no plan outline', async ({ page }) => {
  await openTimeline(page);
  const done = row(page, 'ENTAPPS-82');
  const bar = await done.track.locator('.actual.done').boundingBox();
  const line = await todayX(page, 'ENTAPPS-82');
  expect(bar!.x + bar!.width).toBeLessThanOrEqual(line + 1);
  await expect(done.track.locator('.plan')).toHaveCount(0);
});

test('an in-progress bar is one shape: fill and outline share a start', async ({ page }) => {
  await openTimeline(page);
  const r = row(page, 'ENTAPPS-77');
  const fill = await r.track.locator('.actual').boundingBox();
  const plan = await r.track.locator('.plan').boundingBox();
  expect(Math.abs(fill!.x - plan!.x)).toBeLessThan(2);
});

test('every title is shown in full', async ({ page }) => {
  await openTimeline(page);
  const clipped = await page.locator('.g .lbl .t').evaluateAll((els) => els.filter((e) => e.scrollHeight > e.clientHeight + 1).length);
  expect(clipped).toBe(0);
});

test('Hide completed removes the green bars and nothing else', async ({ page }) => {
  await openTimeline(page);
  const before = await page.locator('.g .lbl').count();
  const done = await page.locator('.g .actual.done').count();
  await page.getByLabel('Hide completed').check();
  await expect(page.locator('.g .lbl')).toHaveCount(before - done);
  await expect(page.locator('.g .actual.done')).toHaveCount(0);
});

test('Days and Weeks both render and the choice is remembered', async ({ page }) => {
  await openTimeline(page);
  await page.click('.segmented button:has-text("Weeks")');
  await expect(page.locator('.g.scale-week')).toHaveCount(1);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.g .track');
  await expect(page.locator('.g.scale-week')).toHaveCount(1);
  await page.click('.segmented button:has-text("Days")');
  await expect(page.locator('.g.scale-day')).toHaveCount(1);
});

// Dragging bars: dates and status from where the bar lands.

test('dragging a plan bar saves the new dates to Jira', async ({ page }) => {
  await openTimeline(page);
  const writes = await captureWrites(page, () => ({ saved: ['start', 'end'] }));
  const r = row(page, 'ENTAPPS-99');
  const day = await dayWidth(page, 'ENTAPPS-99');
  const h = await r.track.locator('.plan .h.r').boundingBox();
  await drag(page, h!, day * 3);
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].url).toBe('/tasks/ENTAPPS-99/plan');
  expect(writes[0].body).toMatchObject({ start: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), end: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
});

test('the live label while dragging names the dates and what will happen', async ({ page }) => {
  await openTimeline(page);
  await captureWrites(page, () => ({ saved: ['start', 'end'] }));
  const r = row(page, 'ENTAPPS-77');
  const day = await dayWidth(page, 'ENTAPPS-77');
  const h = await r.track.locator('.plan .h.r').boundingBox();
  const x = h!.x + h!.width / 2, y = h!.y + h!.height / 2;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x - day * 8, y, { steps: 8 });
  await expect(r.track.locator('.after.live')).toContainText(/–/);
  await expect(r.track.locator('.after.live')).toContainText('done'); // ends before today
  await page.mouse.up();
});

test('ending an in-progress bar before today marks it done, with no prompt', async ({ page }) => {
  await openTimeline(page);
  const writes = await captureWrites(page, () => ({ task: null, plan: null }));
  const r = row(page, 'ENTAPPS-77');
  const day = await dayWidth(page, 'ENTAPPS-77');
  await drag(page, (await r.track.locator('.plan .h.r').boundingBox())!, -day * 8);
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({ method: 'PATCH', url: '/tasks/ENTAPPS-77', body: { status: 'done' } });
  await expect(page.locator('.reopen, [role=alertdialog]')).toHaveCount(0);
  await expect(page.locator('.notice')).toContainText('marked done');
});

test('a finished bar reopens by pulling its right end past today; its body does not move', async ({ page }) => {
  await openTimeline(page);
  const writes = await captureWrites(page, () => ({ task: null, plan: null }));
  const r = row(page, 'ENTAPPS-82');
  const day = await dayWidth(page, 'ENTAPPS-82');
  const before = await r.track.locator('.actual.done').boundingBox();
  await drag(page, before!, day * 6); // grab the body
  await page.waitForTimeout(300);
  const after = await r.track.locator('.actual.done').boundingBox();
  expect(Math.abs(after!.x - before!.x)).toBeLessThan(2);
  expect(writes.length).toBe(0);
  await drag(page, (await r.track.locator('.actual.done .h.r').boundingBox())!, day * 6); // the handle
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].body).toMatchObject({ status: 'inprogress' });
  await expect(page.locator('.notice')).toContainText('reopened');
});

test('dropping a bar wholly after today puts it back to To Do', async ({ page }) => {
  await openTimeline(page);
  const writes = await captureWrites(page, () => ({ task: null, plan: null }));
  const r = row(page, 'ENTAPPS-77');
  const day = await dayWidth(page, 'ENTAPPS-77');
  await drag(page, (await r.track.locator('.plan').boundingBox())!, day * 14);
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0].body).toMatchObject({ status: 'todo' });
});

test('the bar does not jump between the drop and Jira\'s reply', async ({ page }) => {
  await openTimeline(page);
  await captureWrites(page, async () => { await new Promise((res) => setTimeout(res, 900)); return { task: null, plan: null }; });
  const r = row(page, 'ENTAPPS-77');
  const day = await dayWidth(page, 'ENTAPPS-77');
  await drag(page, (await r.track.locator('.plan .h.r').boundingBox())!, -day * 8);
  await page.waitForTimeout(150);
  const during = await r.track.locator('.actual').boundingBox();
  await page.waitForTimeout(1200);
  const after = await r.track.locator('.actual').boundingBox();
  expect(Math.abs(during!.x - after!.x)).toBeLessThan(2);
  expect(Math.abs(during!.width - after!.width)).toBeLessThan(2);
});

// Moving between themes.

test('dragging a ticket name onto another theme relabels it and shows a drop line', async ({ page }) => {
  await openTimeline(page);
  const writes = await captureWrites(page, () => ({ task: null }));
  const src = await row(page, 'ENTAPPS-99').lbl.boundingBox();
  const dst = await page.locator('.g .grp', { hasText: 'IRONCLAD' }).boundingBox();
  const x = src!.x + 80, y = src!.y + src!.height / 2;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, y + 20, { steps: 3 });
  await page.mouse.move(dst!.x + 200, dst!.y + dst!.height + 30, { steps: 12 });
  await expect(page.locator('.dropline span')).toContainText('ENTAPPS-99 → Ironclad CLM');
  await page.mouse.up();
  await expect.poll(() => writes.length).toBe(1);
  expect(writes[0]).toMatchObject({ method: 'PUT', url: '/tasks/ENTAPPS-99/theme', body: { theme: 'pm-theme-2' } });
  await expect(page.locator('.g .lbl.landed')).toHaveCount(1); // the landing glow
});

test('a plain click on a ticket opens its panel, not a move', async ({ page }) => {
  await openTimeline(page);
  const writes = await captureWrites(page);
  await row(page, 'ENTAPPS-99').lbl.click();
  await expect(page.locator('.detail')).toBeVisible();
  await expect(page.locator('.detail .key')).toHaveText('ENTAPPS-99');
  expect(writes.length).toBe(0);
});
