/**
 * Jira renders comment bodies to HTML for us. We trust its text but not its
 * markup: keep plain formatting, links and images, drop everything else
 * (scripts, handlers, styles, forms) so a comment can't run code in /pm.
 */
const ALLOW: Record<string, string[]> = {
  p: [], br: [], b: [], strong: [], i: [], em: [], u: [], s: [], del: [], ins: [],
  ul: [], ol: [], li: [], blockquote: [], pre: [], code: [], tt: [], hr: [],
  h1: [], h2: [], h3: [], h4: [], h5: [], h6: [],
  table: [], thead: [], tbody: [], tr: [], th: [], td: [],
  span: [], div: [],
  a: ['href', 'title'],
  img: ['src', 'alt', 'title', 'width', 'height'],
};

const SAFE_URL = /^(https?:|mailto:|\/)/i;

export function sanitize(html: string): string {
  if (typeof DOMParser === 'undefined') return '';
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const walk = (node: Element) => {
    for (const el of Array.from(node.children)) {
      const tag = el.tagName.toLowerCase();
      const allowed = ALLOW[tag];
      if (!allowed) {
        // Keep the text of unknown wrappers; drop script-like tags outright.
        if (['script', 'style', 'iframe', 'object', 'embed', 'form', 'input', 'button'].includes(tag)) el.remove();
        else el.replaceWith(...Array.from(el.childNodes));
        continue;
      }
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        if (!allowed.includes(name)) el.removeAttribute(attr.name);
        else if ((name === 'href' || name === 'src') && !SAFE_URL.test(attr.value.trim())) el.removeAttribute(attr.name);
      }
      if (tag === 'a') {
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noreferrer noopener');
      }
      walk(el);
    }
  };
  walk(doc.body);
  return doc.body.innerHTML;
}
