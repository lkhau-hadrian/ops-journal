// A doc's look (#108): Hadrian's design hub (Hadrian-MTV/design, src/index.css) laid over a
// section's page when it's shown or printed. The stored page is never changed: the look is a
// stylesheet added on the way out, so "As written" is always one click away. Token values are
// copied from the hub; nothing is imported from it. Pure and client-safe.

export const LOOKS = ["own", "hadrian", "hadrian-navy"] as const;
export type Look = (typeof LOOKS)[number];
export const LOOK_NAME: Record<Look, string> = { hadrian: "Hadrian, light", "hadrian-navy": "Hadrian, navy", own: "As written" };
export const lookOf = (v: unknown): Look => (LOOKS.includes(v as Look) ? (v as Look) : "own");

/** A page that carries its own dark scheme takes every colour from tokens, so it can go navy. */
export const canGoDark = (html: string) => /prefers-color-scheme:\s*dark/.test(html);
/** The ground a section is shown on: navy only for a navy doc and a page that can take it. */
export const groundOf = (look: Look, html: string): "light" | "navy" | null => (look === "own" ? null : look === "hadrian-navy" && canGoDark(html) ? "navy" : "light");

// The hub's tokens, by value (its --color-* and --font-* names, with an h- prefix).
const HUB = `--h-navy:#002548;--h-heritage:#13497d;--h-strato:#70b8fd;--h-gold:#f3a000;--h-gray-alloy:#889199;--h-defense-green:#817d51;
--h-raised:#062e54;--h-raised-hi:#0b3a66;--h-white:#ffffff;
--h-blue-100:#e2f1ff;--h-blue-200:#a2cef7;--h-blue-600:#0258ab;--h-blue-800:#023c74;
--h-gold-100:#fff4de;--h-gold-200:#ffe5b2;--h-gold-300:#fed077;--h-gold-700:#8c5d01;--h-gold-800:#664401;
--h-gray-100:#f4f6f9;--h-gray-200:#e2e7ea;--h-gray-300:#c6cacd;--h-gray-600:#757a7f;--h-gray-700:#5c6167;--h-gray-800:#414448;
--h-status-green:#9bc08f;--h-status-red:#e79089;--h-danger:#e0413a;
--h-sans:"Sohne","Söhne","Test Söhne","Inter",system-ui,-apple-system,Arial,sans-serif;
--h-mono:"Sohne Mono","Söhne Mono","Test Söhne Mono",ui-monospace,"SF Mono",Menlo,monospace;
--h-serif:"Instrument Serif",Georgia,"Times New Roman",serif;`;

// What each role is on each ground. Light is the hub's gray-100 / white ramp with navy ink.
const ROLES = {
  light: `--d-ground:var(--h-gray-100);--d-raised:var(--h-white);--d-raised-hi:var(--h-gray-200);--d-mast:var(--h-navy);
--d-ink:var(--h-navy);--d-dim:var(--h-gray-700);--d-faint:var(--h-gray-600);--d-line:var(--h-gray-300);
--d-accent:var(--h-heritage);--d-accent-ink:var(--h-white);--d-accent-soft:var(--h-blue-100);--d-link:var(--h-blue-600);--d-eyebrow:var(--h-gold-700);--d-mark:var(--h-gold-200);
--d-ok:color-mix(in srgb,var(--h-status-green) 42%,var(--h-navy));--d-ok-bg:color-mix(in srgb,var(--h-status-green) 24%,var(--h-white));
--d-warn:var(--h-gold-800);--d-warn-bg:var(--h-gold-100);
--d-bad:color-mix(in srgb,var(--h-danger) 72%,var(--h-navy));--d-bad-bg:color-mix(in srgb,var(--h-status-red) 22%,var(--h-white));`,
  navy: `--d-ground:var(--h-navy);--d-raised:var(--h-raised);--d-raised-hi:var(--h-raised-hi);--d-mast:var(--h-raised-hi);
--d-ink:var(--h-white);--d-dim:rgb(255 255 255 / .72);--d-faint:rgb(255 255 255 / .5);--d-line:rgb(255 255 255 / .16);
--d-accent:var(--h-strato);--d-accent-ink:var(--h-navy);--d-accent-soft:color-mix(in srgb,var(--h-strato) 16%,var(--h-raised));--d-link:var(--h-strato);--d-eyebrow:var(--h-gold);--d-mark:color-mix(in srgb,var(--h-gold) 38%,var(--h-raised));
--d-ok:var(--h-status-green);--d-ok-bg:color-mix(in srgb,var(--h-status-green) 16%,var(--h-raised));
--d-warn:var(--h-gold-300);--d-warn-bg:color-mix(in srgb,var(--h-gold) 16%,var(--h-raised));
--d-bad:var(--h-status-red);--d-bad-bg:color-mix(in srgb,var(--h-status-red) 16%,var(--h-raised));`,
};

// The names the reports already use for their colours and fonts, pointed at the roles above
// (the last two lines are the running-doc look's own names, lib/doc-kit.ts, so its pages read on either ground).
const MAP = `--bg:var(--d-ground);--paper:var(--d-ground);--ground:var(--d-ground);
--surface:var(--d-raised);--sheet:var(--d-raised);--panel:var(--d-raised);--card:var(--d-raised);
--ink:var(--d-ink);--fg:var(--d-ink);--muted:var(--d-dim);--ink-2:var(--d-dim);--ink-3:var(--d-faint);
--line:var(--d-line);--rule:var(--d-line);--rule-soft:var(--d-line);
--navy:var(--d-accent);--accent:var(--d-accent);--navy-ink:var(--d-accent-ink);--accent-ink:var(--d-accent-ink);--accent-soft:var(--d-accent-soft);--focus:var(--h-strato);
--ok:var(--d-ok);--good:var(--d-ok);--ok-bg:var(--d-ok-bg);--ok-soft:var(--d-ok-bg);--good-soft:var(--d-ok-bg);--add-bg:var(--d-ok-bg);
--amber:var(--d-warn);--warn:var(--d-warn);--amber-bg:var(--d-warn-bg);--warn-soft:var(--d-warn-bg);--note:var(--d-warn-bg);
--overdue:var(--d-bad);--bad:var(--d-bad);--block:var(--d-bad);--overdue-bg:var(--d-bad-bg);--bad-soft:var(--d-bad-bg);--block-soft:var(--d-bad-bg);--del-bg:var(--d-bad-bg);
--code-bg:var(--d-raised-hi);--font-body:var(--h-sans);--font-data:var(--h-mono);--mono:var(--h-mono);
--page:var(--d-ground);--grid:transparent;--hadrian:var(--d-mast);--rich:var(--d-link);--code:var(--d-raised-hi);
--wait:var(--d-link);--wait-bg:var(--d-accent-soft);--later:var(--d-dim);--later-bg:var(--d-raised-hi);--warn-bg:var(--d-warn-bg);--bad-bg:var(--d-bad-bg);`;

// The hub's type: sans body at .975rem / 1.6, h1 tight and bold, section titles (h2) in the
// serif, eyebrows in mono caps and gold. :where() rules only fill in what a page left unstyled.
const TYPE = `html body{font-family:var(--h-sans);-webkit-font-smoothing:antialiased}
html body h1{font-family:var(--h-sans);font-weight:700;letter-spacing:-.02em;line-height:.96}
html body h2{font-family:var(--h-serif);font-weight:400;font-size:2.3rem;line-height:1.08;letter-spacing:0}
html body h3{font-weight:600;line-height:1.25}
html body :is(code,pre,kbd,samp){font-family:var(--h-mono)}
html body :is(.eyebrow,.kicker,.k){font-family:var(--h-mono);letter-spacing:.08em;text-transform:uppercase;color:var(--d-eyebrow)}
:where(body){background:var(--d-ground);color:var(--d-ink);font-size:.975rem;line-height:1.6}
:where(a){color:var(--d-link)}:where(mark){background:var(--d-mark);color:inherit}:where(hr){border:0;border-top:1px solid var(--d-line)}
::selection{background:color-mix(in srgb,var(--h-strato) 45%,transparent)}`;

/** A page already in the running-doc look (lib/doc-kit.ts): it takes a Hadrian look's colours and keeps its own type and spacing. */
const inKit = (html: string) => /<style(?: data-mc-kit)?>:root\{--hadrian:#002548;/.test(html);
// The colours only: its links and its eyebrows read on the look's ground.
const KIT_TINT = `:where(body){background:var(--d-ground);color:var(--d-ink)}::selection{background:color-mix(in srgb,var(--h-strato) 45%,transparent)}`;

/** What goes at the end of a page's head for a look: the serif's web font and the stylesheet. Nothing for "As written". */
export function skinHead(look: Look, html: string): string {
  const ground = groundOf(look, html);
  if (!ground) return "";
  const vars = `:root:root{${HUB}\n${ROLES[ground]}\n${MAP}color-scheme:${ground === "navy" ? "dark" : "light"}}`;
  if (inKit(html)) return `<style data-mc-doc data-look="${look}">${vars}\n${KIT_TINT}</style>`;
  return `<link data-mc-doc rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Inter:wght@400;500;600;700&display=swap">`
    + `<style data-mc-doc data-look="${look}">${vars}\n${TYPE}</style>`;
}

/** A page wearing a look: the skin goes last in its head, after the page's own styles. */
export function withSkin(html: string, look: Look): string {
  const add = skinHead(look, html);
  if (!add) return html;
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, () => `${add}</head>`);
  if (/<body[^>]*>/i.test(html)) return html.replace(/<body[^>]*>/i, (m) => `${m}${add}`);
  return html + add;
}
