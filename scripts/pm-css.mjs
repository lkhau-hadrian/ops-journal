import fs from "node:fs";
import postcss from "postcss";
// Scopes LITT's pm stylesheet under .pm for Mission Control's tracker tab.
//   node scripts/pm-css.mjs <litt>/pm/frontend/src/styles.css src/components/pm/pm.css
const src = fs.readFileSync(process.argv[2], "utf8");
const root = postcss.parse(src);
// The Google Fonts @import is dropped; the page loads it with a <link>, since an
// @import mid-bundle is invalid once Next concatenates stylesheets.
root.walkAtRules("import", (r) => r.remove());
const scope = (sel) => {
  sel = sel.trim();
  if (sel.startsWith(":root")) return ".pm" + sel.slice(5);
  if (sel === "body") return ".pm";
  if (sel === "*") return ".pm, .pm *";
  return ".pm " + sel;
};
const splitSel = (s) => { const out = []; let d = 0, cur = ""; for (const ch of s) { if (ch === "(") d++; if (ch === ")") d--; if (ch === "," && d === 0) { out.push(cur); cur = ""; } else cur += ch; } out.push(cur); return out; };
root.walkRules((rule) => {
  if (rule.parent?.type === "atrule" && /keyframes/.test(rule.parent.name)) return;
  rule.selector = splitSel(rule.selector).map(scope).join(", ");
});
const head = `/* The tracker's stylesheet: LITT pm/frontend/src/styles.css (Hadrian-MTV/litt
   @ 19d4b1c), every rule scoped under .pm so it can't reach Mission Control and
   Mission Control's own classes can't reach it. :root and body became .pm, so
   the tracker's light/dark choice applies to the tracker alone. Regenerate by
   re-scoping the LITT file rather than editing rule by rule. */

/* Mission Control's global classes that share a name with the tracker's
   (.lbl .pill .t .live .chip .num .gantt) roll back to the base layer here;
   the tracker's own rules below still win. */
.pm :is(.lbl, .pill, .t, .live, .chip, .num, .gantt) { all: revert-layer; }
/* Tailwind's preflight strips list markers; Jira's comment and document HTML needs them. */
.pm .rich ul, .pm .doc ul { list-style: disc; padding-left: 22px; } .pm .rich ol, .pm .doc ol { list-style: decimal; padding-left: 22px; }
.pm { min-height: 100%; }
`;
fs.writeFileSync(process.argv[3], head + root.toString());
