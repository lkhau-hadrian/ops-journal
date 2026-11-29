import { expect, test, type CDPSession, type Page } from "@playwright/test";
import path from "node:path";

// Ink at every size, end to end (gh#218, docs/ink-at-every-size.md §10, piece 10), on its own fixture
// doc (made here, through the app), against a preview on a spare port whose OPS_HOME is a copy
// (ink.config.ts), never the live app:
//   1. a pen stroke over a fixture paragraph at 1920 (synthetic pointerType: "pen");
//   2. in the middle panel that section's frame is the pane's width, and the stroke is inside the paragraph's box;
//   3. Show ink hides and shows the marks on each view that has them: the doc in full view and in the
//      middle panel, and the plan's Workshop when MC_INK_PLAN names an MC issue with a plan (the
//      Report on… and PR views join when their pieces land);
//   4. a touch scroll moves the pane and adds no mark, a pen stroke adds one (ink-pen.spec.ts has the rest);
//   5. screenshots at the middle panel, 1512 and 1920, light and dark.

const SHOTS = path.join(__dirname, "..", "..", "test-results", "ink-shots");
const P1 = "The NDA portal went to staging on Friday, and Christen signed off on the intake form the same afternoon, after one more pass on the wording.";
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>Ink fixture</title></head><body><main class="in"><h2>Ink fixture</h2>
<div class="panel plain"><p class="eyebrow">In plain words</p><p id="ink-p1">${P1}</p><p>Two things wait on Lannon: the Box folder for signed NDAs, and the rule for who sees a colleague's matters. Both are small, and both block the release to the whole team.</p></div>
<div class="panel plain"><p>Nothing here is real: this page exists so the ink checks have a paragraph to write on.</p></div></main></body></html>`;

let doc = "", sid = "";
test.describe.configure({ mode: "serial" });
test.beforeAll(async ({ request }) => {
  const made = await (await request.post("/api/docs", { data: { action: "new", dept: "legal", name: "ink-e2e", title: "Ink checks" } })).json();
  doc = made.doc.id;
  const added = await (await request.post(`/api/docs/legal/${doc}`, { data: { action: "add", title: "Ink fixture", chapter: "notes", html: PAGE } })).json();
  sid = added.section.id;
});
const inkCount = async (page: Page) => ((await (await page.request.get(`/api/docs/legal/${doc}/ink`)).json()) as { shapes: unknown[] }).shapes.length;
/** Scrolls `scope`'s pane so the fixture section is near its top, again once the pages above it have loaded. */
async function toFixture(page: Page, scope = "") {
  for (let i = 0; i < 3; i++) {
    await page.evaluate(([scope, sid]) => { const el = document.querySelector(`${scope} .dx-pane`)!, s = document.getElementById(sid)!; el.scrollTop += s.getBoundingClientRect().top - el.getBoundingClientRect().top - 80; }, [scope, sid] as const);
    await page.waitForTimeout(1200);
  }
}
/** The fixture paragraph's box on screen, and how wide its frame lays the page out. */
async function para(page: Page, scope = "") {
  const frame = page.frames().find((f) => f.url().includes(`/s/${sid}?`))!, box = (await page.locator(`${scope} section[id="${sid}"] iframe`).boundingBox())!;
  const r = await frame.evaluate(() => { const b = document.getElementById("ink-p1")!.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, iw: innerWidth, lh: parseFloat(getComputedStyle(document.getElementById("ink-p1")!).lineHeight) || 24 }; });
  const k = box.width / r.iw;
  return { iw: r.iw, frameW: box.width, box: { x: box.x + r.x * k, y: box.y + r.y * k, width: r.w * k, height: r.h * k }, lh: r.lh * k };
}
async function penStroke(cdp: CDPSession, x1: number, x2: number, y: number) {
  const ev = (type: string, x: number) => cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, pointerType: "pen", force: 0.6 } as never);
  await ev("mouseMoved", x1); await ev("mousePressed", x1);
  for (let i = 1; i <= 14; i++) await ev("mouseMoved", x1 + ((x2 - x1) * i) / 14);
  await ev("mouseReleased", x2);
}
async function openPanel(page: Page) {
  await page.goto("/flow", { waitUntil: "load" });
  await page.waitForTimeout(1500);
  // The map remembers an open doc panel: open it only if it isn't already.
  if (!(await page.locator(".dx-panel .dx-pane").count())) await page.getByRole("button", { name: "Doc", exact: true }).first().click();
  await page.locator(".dx-panel .dx-pane").waitFor({ timeout: 15_000 });
  await page.waitForTimeout(1500);
  await page.locator(".dx-ph select").selectOption(`legal/${doc}`);
  await page.waitForTimeout(2500);
  await toFixture(page, ".dx-panel");
}
let id = "";

test("1. a pen stroke over the fixture paragraph at 1920", async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(`/docs/legal/${doc}`, { waitUntil: "load" });
  await page.locator(".dx-pane").waitFor(); await page.waitForTimeout(2000);
  await toFixture(page);
  const p = await para(page), before = await inkCount(page), cdp = await page.context().newCDPSession(page);
  expect(p.iw, "full view lays the page out at the column's width").toBe(1038);
  await page.mouse.move(p.box.x + 40, p.box.y + p.lh / 2);
  await page.keyboard.press("p");
  await penStroke(cdp, p.box.x + 40, p.box.x + Math.min(360, p.box.width - 40), p.box.y + p.lh / 2);
  await page.waitForTimeout(1500);
  const shapes = ((await (await page.request.get(`/api/docs/legal/${doc}/ink`)).json()) as { shapes: { id: string; at?: { k: string } }[] }).shapes;
  expect(shapes.length).toBe(before + 1);
  id = shapes.at(-1)!.id;
  expect(shapes.at(-1)!.at?.k, "hooked on its paragraph").toBeTruthy();
  const mark = (await page.locator(`[data-ink-id="${id}"]`).boundingBox())!;
  expect(mark.x >= p.box.x - 1 && mark.x + mark.width <= p.box.x + p.box.width + 1 && mark.y >= p.box.y - 1 && mark.y + mark.height <= p.box.y + p.box.height + 1, "drawn on the paragraph").toBe(true);
});

test("2. in the middle panel the page reflows to the pane and the stroke is on its paragraph", async ({ page }) => {
  await page.setViewportSize({ width: 1512, height: 982 });
  await openPanel(page);
  const p = await para(page, ".dx-panel"), pane = await page.evaluate(() => document.querySelector(".dx-panel .dx-outer")!.getBoundingClientRect().width);
  expect(p.iw, "laid out at the pane's width, not the column's").toBeLessThan(1000);
  expect(Math.abs(p.frameW - p.iw), "shown at 1:1, as an ink-free page is").toBeLessThan(2);
  expect(Math.abs(p.iw - (pane - 2)), "the pane's width").toBeLessThan(3);
  const mark = (await page.locator(`.dx-panel [data-ink-id="${id}"]`).boundingBox())!;
  expect(mark.x >= p.box.x - 1 && mark.x + mark.width <= p.box.x + p.box.width + 1 && mark.y >= p.box.y - 1 && mark.y + mark.height <= p.box.y + p.box.height + 1, "the stroke inside the paragraph's box").toBe(true);
});

test("3. Show ink hides and shows the marks on each view that has them", async ({ page }) => {
  const toggle = async (scope: string, mark: string) => {
    const box = page.locator(scope).getByLabel("Show ink").first();
    await box.uncheck(); await page.waitForTimeout(300);
    const off = await page.locator(mark).count();
    await box.check(); await page.waitForTimeout(300);
    return [off, await page.locator(mark).count()];
  };
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto(`/docs/legal/${doc}`, { waitUntil: "load" }); await page.locator(".dx-pane").waitFor(); await page.waitForTimeout(2000);
  await toFixture(page);
  expect(await toggle("body", `[data-ink-id="${id}"]`), "the doc, full view").toEqual([0, 1]);
  await page.setViewportSize({ width: 1512, height: 982 });
  await openPanel(page);
  expect(await toggle(".dx-panel", `.dx-panel [data-ink-id="${id}"]`), "the doc, middle panel").toEqual([0, 1]);
  const plan = process.env.MC_INK_PLAN;
  if (plan) {
    await page.goto(`/t/mc/${plan}`, { waitUntil: "load" }); await page.locator('[data-ink^="step:"]').first().waitFor(); await page.waitForTimeout(1500);
    const marks = await page.locator(".ik [data-ink-id]").count();
    const [off, on] = await toggle(".ik", ".ik [data-ink-id]");
    expect([off, on], "the plan's Workshop").toEqual([0, marks]);
  }
});

test("4. a finger scrolls and draws nothing; a pen draws", async ({ page }) => {
  await page.setViewportSize({ width: 1512, height: 982 });
  await page.goto(`/docs/legal/${doc}`, { waitUntil: "load" }); await page.locator(".dx-pane").waitFor(); await page.waitForTimeout(2000);
  await toFixture(page);
  const pane = (await page.locator(".dx-pane").boundingBox())!, cdp = await page.context().newCDPSession(page);
  await page.mouse.move(pane.x + pane.width / 2, pane.y + pane.height / 2);
  await page.keyboard.press("p");
  const before = await inkCount(page), top = await page.evaluate(() => document.querySelector(".dx-pane")!.scrollTop);
  // The fixture is the doc's last section, so the pane is at its end: the finger pulls the page back up.
  await cdp.send("Input.synthesizeScrollGesture", { x: pane.x + pane.width / 2, y: pane.y + pane.height * 0.3, yDistance: 300, gestureSourceType: "touch", speed: 1500 });
  await page.waitForTimeout(1200);
  expect(top - await page.evaluate(() => document.querySelector(".dx-pane")!.scrollTop), "the pane scrolled under a finger").toBeGreaterThan(100);
  expect(await inkCount(page)).toBe(before);
  await page.evaluate((t) => { document.querySelector(".dx-pane")!.scrollTop = t; }, top); await page.waitForTimeout(600);
  const p = await para(page);
  await penStroke(cdp, p.box.x + 40, p.box.x + 200, p.box.y + p.lh * 1.5);
  await page.waitForTimeout(1500);
  expect(await inkCount(page)).toBe(before + 1);
});

test("5. screenshots: the middle panel, 1512 and 1920, light and dark", async ({ browser }) => {
  test.setTimeout(300_000); // eight views, each loaded and scrolled to the fixture
  for (const scheme of ["light", "dark"] as const) {
    const ctx = await browser.newContext({ colorScheme: scheme }), page = await ctx.newPage();
    for (const [w, h] of [[1512, 982], [1920, 1080]] as const) {
      await page.setViewportSize({ width: w, height: h });
      await page.goto(`/docs/legal/${doc}`, { waitUntil: "load" }); await page.locator(".dx-pane").waitFor(); await page.waitForTimeout(2000);
      await toFixture(page);
      await page.screenshot({ path: path.join(SHOTS, `full-${w}-${scheme}.png`) });
      await openPanel(page);
      await page.screenshot({ path: path.join(SHOTS, `panel-${w}-${scheme}.png`) });
    }
    await ctx.close();
  }
});
