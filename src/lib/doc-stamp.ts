// A doc's stamp (#205, F3): one small answer the reader polls every 4 s, read from the doc's
// metadata and its ink file only (never a section's HTML, beyond plan-live's cache of which
// versions hold a live picture). The shape and what it means: v2/src/lib/doc-stamp.ts. Server only.
import { createHash } from "node:crypto";
import { pagesOf } from "./doc-kit.ts";
import { readDoc, readInk } from "./docs.ts";
import { liveStamp } from "./plan-live.ts";
import type { DocStamp } from "../../v2/src/lib/doc-stamp.ts";

/** The doc's stamp, or null when there's no such doc. */
export function docStamp(dept: string, doc: string): DocStamp | null {
  const m = readDoc(dept, doc);
  if (!m) return null;
  const st: DocStamp = { doc: createHash("sha1").update(JSON.stringify(m)).digest("hex").slice(0, 12), inkRev: readInk(dept, doc).rev, sections: {}, at: {}, by: {}, live: liveStamp(dept, doc) };
  for (const s of pagesOf(m)) {
    const v = s.versions.at(-1);
    if (!v) continue;
    st.sections[s.id] = v.n; st.at[s.id] = v.at; st.by[s.id] = v.by;
  }
  return st;
}
