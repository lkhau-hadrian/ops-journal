import { expect, test, type CDPSession, type Page } from "@playwright/test";

// The pen draws and a finger scrolls (gh#215, docs/ink-at-every-size.md §7). With the pen tool on:
// a touch scroll gesture moves the pane and adds no mark; a pen stroke adds one, and switches
// "Pen only" on (once, with a toast); then a mouse no longer draws; the pen's eraser end takes the
// stroke away. Before any pen, the mouse draws as it always has. Runs on a copy (ink.config.ts).

const DOC = process.env.MC_INK_DOC ?? "legal/legal";
const count = async (page: Page) => ((await (await page.request.get(`/api/docs/${DOC}/ink`)).json()) as { shapes: unknown[] }).shapes.length;
const settle = (page: Page) => page.waitForTimeout(1200); // the 400 ms save, and its answer
/** The doc, scrolled past its brief to its pages; and a point where the ink is under the pointer, not a section's header band. */
async function open(page: Page) {
  await page.goto(`/docs/${DOC}`, { waitUntil: "load" });
  await page.locator(".dx-pane").waitFor();
  await page.waitForTimeout(2500);
  await page.evaluate(() => { const el = document.querySelector(".dx-pane")!, s = document.querySelectorAll<HTMLElement>("section.dx-sec")[1]; el.scrollTop += s.getBoundingClientRect().top - el.getBoundingClientRect().top - 40; });
  await page.waitForTimeout(1200);
  const box = (await page.locator(".dx-pane").boundingBox())!;
  await page.keyboard.press("p");
  const y = await page.evaluate(([x, y0, y1]) => { for (let y = y0; y < y1; y += 10) if (document.elementFromPoint(x, y)?.closest(".dx-inksvg") && document.elementFromPoint(x + 150, y)?.closest(".dx-inksvg")) return y; return null; }, [box.x + 200, box.y + 120, box.y + box.height - 160]);
  expect(y, "a point over the ink, not over a band or the brief").not.toBeNull();
  return { ...box, at: { x: box.x + 200, y: y! } };
}
/** A stroke through CDP, as a pen (pressure 0.6) or a mouse. */
async function stroke(cdp: CDPSession, x: number, y: number, pointerType: "pen" | "mouse") {
  const ev = (type: string, dx: number) => cdp.send("Input.dispatchMouseEvent", { type, x: x + dx, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, pointerType, force: pointerType === "pen" ? 0.6 : 0 } as never);
  await ev("mouseMoved", 0); await ev("mousePressed", 0);
  for (let i = 1; i <= 10; i++) await ev("mouseMoved", i * 12);
  await ev("mouseReleased", 120);
}

/** The pen's eraser end (buttons 32), as the page gets it: CDP can't press that button, so these are PointerEvents the page dispatches. */
async function eraserEnd(page: Page, x: number, y: number) {
  await page.evaluate(([x, y]) => {
    const fire = (type: string, dx: number) => document.elementFromPoint(x + dx, y)!.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 77, pointerType: "pen", isPrimary: true, clientX: x + dx, clientY: y, button: type === "pointermove" ? -1 : 5, buttons: type === "pointerup" ? 0 : 32, pressure: 0.5 }));
    fire("pointerdown", 0);
    for (let i = 1; i <= 12; i++) fire("pointermove", i * 10);
    fire("pointerup", 120);
  }, [x, y]);
}

test("a finger scrolls and draws nothing; the pen draws; then Pen only is on and the mouse doesn't", async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.removeItem("mc-ink-pen-only"); } catch {} });
  const box = await open(page), cdp = await page.context().newCDPSession(page);
  const before = await count(page), top = await page.evaluate(() => document.querySelector(".dx-pane")!.scrollTop);
  await cdp.send("Input.synthesizeScrollGesture", { x: box.x + box.width / 2, y: box.y + box.height * 0.7, yDistance: -500, gestureSourceType: "touch", speed: 1500 });
  await page.waitForTimeout(800);
  const moved = await page.evaluate(() => document.querySelector(".dx-pane")!.scrollTop) - top;
  expect(moved, "the pane scrolled under a finger").toBeGreaterThan(200);
  await settle(page);
  expect(await count(page), "and no mark was added").toBe(before);

  // Back where the pen will write: the scroll moved the page.
  await page.evaluate((top) => { document.querySelector(".dx-pane")!.scrollTop = top; }, top);
  await page.waitForTimeout(600);
  await stroke(cdp, box.at.x, box.at.y, "pen");
  await settle(page);
  expect(await count(page), "a pen stroke adds one mark").toBe(before + 1);
  await expect(page.locator(".dx-pentoast")).toBeVisible();
  await expect(page.getByLabel("Pen only")).toBeChecked();

  await stroke(cdp, box.at.x, box.at.y + 40, "mouse");
  await settle(page);
  expect(await count(page), "with Pen only on, the mouse draws nothing").toBe(before + 1);

  await eraserEnd(page, box.at.x, box.at.y);
  await settle(page);
  expect(await count(page), "the pen's eraser end takes the stroke away").toBe(before);
});

test("before any pen, the mouse draws as it always has", async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.removeItem("mc-ink-pen-only"); } catch {} });
  const box = await open(page), cdp = await page.context().newCDPSession(page);
  const before = await count(page);
  await stroke(cdp, box.at.x, box.at.y, "mouse");
  await settle(page);
  expect(await count(page)).toBe(before + 1);
  await expect(page.getByLabel("Pen only")).not.toBeChecked();
  await page.keyboard.press("Meta+z"); // leave the copy as it was
  await settle(page);
  expect(await count(page)).toBe(before);
});
