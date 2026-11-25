import { expect, test, type Page } from "@playwright/test";
import path from "node:path";

// Works on a 15" MacBook (gh#75): every V2 view at 1440, 1512 and 1920 wide never scrolls
// sideways and never clips a word (an ellipsis or a line clamp is fine); the map's chat and
// side panel are one drawer you size by its edge, whose side panel folds to a strip of icons.
// Reads the live app (layout.config.ts); opening a chat here only reads, it never sends.

const SIZES = [{ width: 1440, height: 900 }, { width: 1512, height: 982 }, { width: 1920, height: 1080 }];
const SHOTS = path.join(__dirname, "screens", "75", process.env.SHOTS ?? "after");

/** A ticket on the build loop, so its workspace has seats to chat with. */
async function loopTicket(page: Page) {
  const f = await (await page.request.get("/api/flow")).json() as { seats: { kind: string; parent: string | null; dept: string | null }[] };
  const b = f.seats.find((s) => s.kind === "builder" && s.dept === "legal") ?? f.seats.find((s) => s.kind === "builder");
  return { dept: b?.dept ?? "legal", key: b?.parent?.slice(4) ?? "ENTAPPS-320" };
}

/** Opens a chat on the flow map: a director's card when it's on screen, else the inbox's "Open its chat". */
async function openMapChat(page: Page) {
  await page.locator(".fm-card").first().waitFor();
  await page.waitForTimeout(800); // the first fit
  const board = (await page.locator(".fm-board").boundingBox())!;
  for (const id of ["dir:legal", "dir:entapps", "dir:people-ops", "vp"]) {
    const b = await page.locator(`[data-seat="${id}"]`).boundingBox();
    if (!b) continue;
    const x = b.x + b.width / 2, y = b.y + Math.min(14, b.height / 2);
    if (x > board.x && x < board.x + board.width && y > board.y + 50 && y < board.y + board.height) { await page.mouse.click(x, y); break; }
  }
  if (!(await page.locator(".fm-chat").count())) await page.getByRole("button", { name: "Open its chat" }).first().click();
  await page.locator(".fm-chat .cvs").waitFor();
  await page.waitForTimeout(1500);
}

type View = { name: string; path: (t: { dept: string; key: string }) => string; open?: (p: Page) => Promise<void> };
const VIEWS: View[] = [
  { name: "gantt", path: () => "/" },
  { name: "bell", path: () => "/", open: async (p) => { await p.locator(".bell-b").click(); await p.locator(".bell-p").waitFor(); } },
  { name: "flow", path: () => "/flow", open: async (p) => { await p.locator(".fm-card").first().waitFor(); } },
  { name: "flow-chat", path: () => "/flow", open: openMapChat },
  { name: "ticket", path: (t) => `/t/${t.dept}/${t.key}?tab=loop`, open: async (p) => { await p.locator(".ws-seat").first().waitFor(); } },
  { name: "ticket-chat", path: (t) => `/t/${t.dept}/${t.key}?tab=loop`, open: async (p) => { await p.locator(".ws-seat").first().click(); await p.locator(".ws .cvs").waitFor(); } },
  { name: "ticket-map", path: (t) => `/t/${t.dept}/${t.key}?tab=map`, open: async (p) => { await p.locator(".sm-board").waitFor(); } },
  { name: "ticket-map-chat", path: (t) => `/t/${t.dept}/${t.key}?tab=map&manager` },
  { name: "control-room", path: () => "/org", open: async (p) => { await p.locator(".cr-line").first().waitFor(); } },
  { name: "prs", path: () => "/prs", open: async (p) => { await p.locator(".pr-sum").waitFor(); } },
];

async function show(page: Page, v: View) {
  const t = await loopTicket(page);
  await page.goto(v.path(t), { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {}); // the map re-reads every 4s
  if (v.open) await v.open(page);
  await page.waitForTimeout(600);
}

/** Every box whose words run past its edge: hidden behind overflow, or spilling over a neighbour. */
function clipped() {
  const canvas = ".fm-cards, .fm-board svg, .sm-board svg, .tm-board, .cv-board, .sk-layer, .cvs-body";
  const out: string[] = [];
  for (const el of document.querySelectorAll<HTMLElement>("body *")) {
    if (el.closest(canvas) || el instanceof SVGElement) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || r.right <= 0 || r.left >= innerWidth || r.bottom <= 0 || r.top >= innerHeight) continue;
    const cs = getComputedStyle(el);
    if (cs.display === "inline" || cs.display === "contents" || /auto|scroll/.test(cs.overflowX)) continue;
    if (cs.textOverflow === "ellipsis" || (cs.webkitLineClamp && cs.webkitLineClamp !== "none")) continue;
    if (el.scrollWidth <= el.clientWidth + 1) continue;
    const ownText = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
    const hides = cs.overflowX === "hidden" || cs.overflowX === "clip";
    if (!ownText && !(hides && el.innerText.trim())) continue;
    if (hides && el.matches(".fm-board, .sm-board, .ws-grid")) continue; // pan-and-zoom planes: their edge is a window onto the plane
    out.push(`${el.tagName.toLowerCase()}.${[...el.classList].join(".")} ${el.clientWidth}<${el.scrollWidth} “${el.innerText.trim().replace(/\s+/g, " ").slice(0, 50)}”`);
  }
  return out;
}

for (const size of SIZES) {
  test.describe(`${size.width}×${size.height}`, () => {
    test.use({ viewport: size });
    for (const v of VIEWS) {
      test(`${v.name} fits`, async ({ page }) => {
        await show(page, v);
        const { sw, iw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth }));
        expect(sw, "no sideways scroll").toBeLessThanOrEqual(iw);
        expect(await page.evaluate(clipped), "no clipped words").toEqual([]);
      });
    }
  });
}

test.describe("the drawer at 1512", () => {
  test.use({ viewport: { width: 1512, height: 982 } });
  test("is sized by its edge, keeps the size, and its side panel folds to icons", async ({ page }) => {
    await page.goto("/flow");
    await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("mc-v3-drawer")) localStorage.removeItem(k); });
    await page.reload();
    await openMapChat(page);
    const chat = page.locator(".fm-chat");
    const w0 = (await chat.boundingBox())!.width;
    expect(w0, "the chat has room to read").toBeGreaterThanOrEqual(560);

    const grip = page.getByRole("separator", { name: /size the drawer/ });
    const g = (await grip.boundingBox())!;
    await page.mouse.move(g.x + g.width / 2, g.y + 300);
    await page.mouse.down();
    await page.mouse.move(g.x + g.width / 2 - 120, g.y + 300, { steps: 6 });
    await page.mouse.up();
    const w1 = (await chat.boundingBox())!.width;
    expect(w1, "dragging the edge widens it").toBeGreaterThan(w0 + 100);

    await page.reload();
    await openMapChat(page);
    expect(Math.abs((await chat.boundingBox())!.width - w1), "the width survives a reload").toBeLessThanOrEqual(2);

    // On a laptop the side panel waits as a strip of icons while a chat is open; open it, then fold it back.
    const rail = page.locator(".dr-rail");
    if (!(await rail.count())) await page.getByRole("button", { name: "Fold the side panel into icons" }).click();
    expect((await rail.boundingBox())!.width, "the strip is narrow").toBeLessThanOrEqual(48);
    await rail.getByRole("button", { name: "Messages" }).click();
    await expect(page.locator(".fm-side")).toBeVisible();
    await expect(page.locator(".fm-side .fm-tabs button.on")).toHaveText(/Messages/);
    await page.getByRole("button", { name: "Fold the side panel into icons" }).click();
    await expect(rail).toBeVisible();
  });
});

// Sizing a panel never moves the map (gh#167): the pan and zoom you left stay put through every
// drag, double-click, fold, open and close of the doc, the chat and the side panel; Fit still fits.
for (const width of [1512, 1920]) {
  test.describe(`the map's view at ${width}`, () => {
    test.use({ viewport: { width, height: width === 1512 ? 982 : 1080 } });
    test("stays where you left it while the panels change size", async ({ page }) => {
      await page.goto("/flow");
      await page.evaluate(() => { for (const k of Object.keys(localStorage)) if (k.startsWith("mc-v3-drawer") || k === "mc-v3-doc-open") localStorage.removeItem(k); });
      await page.reload();
      await page.locator(".fm-card").first().waitFor();
      await page.waitForTimeout(800); // the first fit
      const view = () => page.locator(".fm-cards").evaluate((el) => (el as HTMLElement).style.transform);
      const fitted = await view();

      // Pan off to a corner and zoom in, as you would to read one branch.
      const board = (await page.locator(".fm-board").boundingBox())!;
      await page.mouse.move(board.x + board.width / 2, board.y + board.height / 2);
      await page.mouse.wheel(-400, -250);
      await page.getByRole("button", { name: "Zoom in" }).click();
      await page.waitForTimeout(200);
      const mine = await view();
      expect(mine, "panned and zoomed away from the fit").not.toBe(fitted);
      const same = async (what: string) => { await page.waitForTimeout(250); expect(await view(), what).toBe(mine); };

      const drag = async (name: RegExp, dx: number) => {
        const g = (await page.getByRole("separator", { name }).boundingBox())!;
        await page.mouse.move(g.x + g.width / 2, g.y + 300);
        await page.mouse.down();
        await page.mouse.move(g.x + g.width / 2 + dx, g.y + 300, { steps: 6 });
        await page.mouse.up();
      };

      // The doc: open it, drag its edge wider and narrower, reset it, close it.
      await page.locator(".fm-side .fm-tabs").getByRole("button", { name: "Doc" }).click();
      await page.locator(".dr-doc").waitFor();
      await same("opening the doc");
      const w0 = (await page.locator(".dr-doc").boundingBox())!.width;
      await drag(/size the doc/, -160);
      expect((await page.locator(".dr-doc").boundingBox())!.width, "the drag widened the doc").toBeGreaterThan(w0 + 100);
      await same("dragging the doc wider");
      await drag(/size the doc/, 120);
      await same("dragging the doc narrower");
      await page.getByRole("separator", { name: /size the doc/ }).dblclick();
      await same("resetting the doc's width");
      await page.getByRole("button", { name: "Close the doc" }).click();
      await expect(page.locator(".dr-doc")).toHaveCount(0);
      await same("closing the doc");

      // The chat: open it, drag the drawer's edge, fold and open the side panel, close it.
      await openMapChat(page);
      await same("opening the chat");
      await drag(/size the drawer/, -120);
      await same("dragging the chat wider");
      await drag(/size the drawer/, 80);
      await same("dragging the chat narrower");
      const rail = page.locator(".dr-rail");
      if (await rail.count()) await page.getByRole("button", { name: "Open the side panel" }).click();
      else await page.getByRole("button", { name: "Fold the side panel into icons" }).click();
      await same("folding or opening the side panel");
      await page.locator(".fm-chat").getByRole("button", { name: "Close", exact: true }).click();
      await expect(page.locator(".fm-chat")).toHaveCount(0);
      await same("closing the chat");

      await page.getByRole("button", { name: "Fit", exact: true }).click();
      await page.waitForTimeout(200);
      expect(await view(), "Fit still fits").not.toBe(mine);
    });
  });
}

test.describe("screenshots at 1512", () => {
  test.use({ viewport: { width: 1512, height: 982 } });
  for (const v of VIEWS) {
    test(`shot ${v.name}`, async ({ page }) => {
      await show(page, v);
      await page.screenshot({ path: path.join(SHOTS, `${v.name}.png`) });
    });
  }
});
