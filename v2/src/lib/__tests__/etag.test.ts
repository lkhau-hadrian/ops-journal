// An answer under its ETag (gh#395): an unchanged second ask gets a 304 and no body; a changed one gets 200 and the new hash.
import assert from "node:assert/strict";
import test from "node:test";
import { etagOf, jsonOr304, matches } from "../etag.ts";

const ask = (tag?: string | null) => new Request("http://mc/api/workshop/ENT-1", tag ? { headers: { "If-None-Match": tag } } : {});

test("the first ask gets the body under its hash", async () => {
  const r = jsonOr304(ask(), { plan: { revision: 2 } });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("ETag"), etagOf(JSON.stringify({ plan: { revision: 2 } })));
  assert.equal(r.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await r.json(), { plan: { revision: 2 } });
});

test("an unchanged second ask gets a 304 with an empty body", async () => {
  const first = jsonOr304(ask(), { plan: { revision: 2 } }), tag = first.headers.get("ETag");
  const again = jsonOr304(ask(tag), { plan: { revision: 2 } });
  assert.equal(again.status, 304);
  assert.equal(again.headers.get("ETag"), tag);
  assert.equal(await again.text(), "");
});

test("a changed answer gets 200 and the new hash", async () => {
  const tag = jsonOr304(ask(), { plan: { revision: 2 } }).headers.get("ETag");
  const changed = jsonOr304(ask(tag), { plan: { revision: 3 } });
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.get("ETag"), tag);
  assert.equal(changed.headers.get("ETag"), etagOf(JSON.stringify({ plan: { revision: 3 } })));
  assert.deepEqual(await changed.json(), { plan: { revision: 3 } });
});

test("If-None-Match: a list, a weak tag and * all match; another tag doesn't", () => {
  assert.ok(matches(`"a", "b"`, `"b"`));
  assert.ok(matches(`W/"b"`, `"b"`));
  assert.ok(matches("*", `"b"`));
  assert.ok(!matches(`"a"`, `"b"`));
  assert.ok(!matches(null, `"b"`));
});
