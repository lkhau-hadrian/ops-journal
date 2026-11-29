// A preview's page (gh#217) in a real browser: shown from srcdoc in a frame with scripts and no
// same-origin, FRAME_CSP as its meta stops it reaching anything, and a page's own looser meta can't
// undo that (a meta only adds a policy). Skipped where headless Chromium can't start.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Browser } from "playwright";
import { FRAME_CSP, withCspMeta, withHelper } from "../doc-frame.ts";

const browser: Browser | null = await import("playwright").then((p) => p.chromium.launch()).catch(() => null);
after(async () => { await browser?.close(); });
const skip = () => (browser ? false : "headless Chromium can't start here");

// The page tries the network three ways and says what the browser did.
const PAGE = (own = "") => `<!doctype html><html><head>${own}<meta charset="utf-8"></head><body><p>Report</p><script>
var seen=[];document.addEventListener("securitypolicyviolation",function(e){seen.push(e.effectiveDirective)});
Promise.allSettled([fetch("https://example.com/x"),new Promise(function(ok,no){var x=new XMLHttpRequest();x.onload=ok;x.onerror=no;x.open("GET","https://example.com/y");x.send()})])
.then(function(r){setTimeout(function(){parent.postMessage({mc:1,t:"net",fetch:r[0].status,xhr:r[1].status,seen:seen,origin:String(location.origin)},"*")},200)});
</script></body></html>`;

async function run(html: string) {
  const page = await browser!.newPage();
  // The network is never really asked: every request the frame makes is answered here, so a request that got out shows as "fulfilled".
  await page.route("https://example.com/**", (r) => r.fulfill({ status: 200, body: "ok", headers: { "Access-Control-Allow-Origin": "*" } }));
  await page.setContent(`<!doctype html><body><iframe id="f" sandbox="allow-scripts"></iframe><script>window.__m=[];addEventListener("message",function(e){if(e.data&&e.data.t==="net")window.__m.push(e.data)})</script></body>`);
  await page.evaluate((s) => { (document.getElementById("f") as HTMLIFrameElement).srcdoc = s; }, html);
  await page.waitForFunction(() => (window as unknown as { __m: unknown[] }).__m.length > 0, null, { timeout: 8000 });
  const m = (await page.evaluate(() => (window as unknown as { __m: { fetch: string; xhr: string; seen: string[]; origin: string }[] }).__m[0]));
  await page.close();
  return m;
}

test("the meta is FRAME_CSP, right after the doctype, before anything in the page", () => {
  const out = withCspMeta(withHelper(PAGE(), "preview"));
  assert.match(out, /^<!doctype html><meta data-mc-doc http-equiv="Content-Security-Policy" content="([^"]+)">/);
  assert.equal(/content="([^"]+)"/.exec(out)![1], FRAME_CSP);
  assert.ok(out.indexOf("Content-Security-Policy") < out.indexOf("<script"));
  assert.match(withCspMeta("<p>no doctype</p>"), /^<meta data-mc-doc http-equiv="Content-Security-Policy"/);
});

test("without the meta the page reaches the network: the control", { skip: skip() }, async () => {
  const m = await run(PAGE());
  assert.equal(m.fetch, "fulfilled");
});

test("with it, a preview page can't fetch() or XHR, and has no origin of its own", { skip: skip() }, async () => {
  const m = await run(withCspMeta(withHelper(PAGE(), "preview")));
  assert.equal(m.fetch, "rejected");
  assert.equal(m.xhr, "rejected");
  assert.ok(m.seen.includes("connect-src"), "the browser says the CSP stopped it");
  assert.equal(m.origin, "null", "no same-origin: it can't read the app's storage or cookies");
});

test("a page's own meta saying connect-src * can't loosen it", { skip: skip() }, async () => {
  const m = await run(withCspMeta(PAGE(`<meta http-equiv="Content-Security-Policy" content="default-src *; connect-src *; script-src * 'unsafe-inline'">`)));
  assert.equal(m.fetch, "rejected");
  assert.ok(m.seen.includes("connect-src"));
});
