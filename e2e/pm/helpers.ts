import { expect, type Page, type Route } from '@playwright/test';

/** Open the timeline and wait for the first board load. */
export async function openTimeline(page: Page) {
  await page.goto('/project/legal?tab=gantt', { waitUntil: 'networkidle' }); // MC: Legal's Gantt tab
  await page.waitForSelector('.g .track', { timeout: 60_000 });
  await page.waitForTimeout(300); // fonts + first paint
}

/** The row for a ticket: its label and its track. */
export function row(page: Page, key: string) {
  const lbl = page.locator('.lbl', { hasText: key });
  return { lbl, track: lbl.locator('xpath=following-sibling::div[1]') };
}

/** Pixel width of one day column on a track. */
export async function dayWidth(page: Page, key: string) {
  const t = row(page, key).track;
  const box = await t.boundingBox();
  const cols = await t.locator('i').count();
  return box!.width / cols;
}

/** Drag from the centre of `box` by `dx` pixels in two steps, as a hand would. */
export async function drag(page: Page, box: { x: number; y: number; width: number; height: number }, dx: number, dy = 0) {
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 5 });
  await page.mouse.move(x + dx, y + dy, { steps: 6 });
  await page.mouse.up();
}

export type Captured = { method: string; url: string; body: unknown };

/**
 * Intercept every write to the /pm API so nothing reaches Jira, and record
 * what the page tried to send. Reads pass through to the real API.
 */
export async function captureWrites(page: Page, reply: (r: Route) => Promise<unknown> | unknown = () => ({ ok: true })) {
  const writes: Captured[] = [];
  await page.route('**/api/pm/**', async (r) => {
    const req = r.request();
    if (req.method() === 'GET') return r.continue();
    let body: unknown = null;
    try { body = JSON.parse(req.postData() ?? 'null'); } catch { body = req.postData(); }
    writes.push({ method: req.method(), url: req.url().replace(/^.*\/api\/pm\/[^/]+/, ''), body });
    const out = await reply(r);
    await r.fulfill({ status: req.method() === 'POST' ? 201 : 200, contentType: 'application/json', body: JSON.stringify(out) });
  });
  return writes;
}

export async function todayX(page: Page, key: string) {
  const line = await row(page, key).track.locator('.today').boundingBox();
  return line!.x;
}

export { expect };

/** The key of a ticket currently in the given state, so a test survives the live board changing. */
export async function keyIn(page: Page, state: 'todo' | 'inprogress' | 'done'): Promise<string | null> {
  const sel = state === 'done' ? '.g .actual.done' : state === 'inprogress' ? '.g .actual.inprog' : '.g .plan.todo';
  if ((await page.locator(sel).count()) === 0) return null; // the live board may have none in this state
  const track = page.locator(sel).first().locator('xpath=ancestor::div[contains(@class,"track")][1]');
  const lbl = track.locator('xpath=preceding-sibling::button[1]');
  return (await lbl.getAttribute('data-key'))!;
}
