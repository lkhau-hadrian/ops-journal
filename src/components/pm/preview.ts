import { sanitize } from './sanitize';

/**
 * How a Jira attachment can be read inside the panel, by type. PDFs and
 * images render natively; Word documents are converted to HTML in the
 * browser (mammoth) and pass through the same sanitiser as Jira comments;
 * plain text is shown as is. Anything else can only be downloaded.
 */
export type PreviewKind = 'pdf' | 'image' | 'docx' | 'text' | 'none';

export function previewKind(name: string, mime: string): PreviewKind {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (mime.startsWith('image/') && !mime.includes('svg')) return 'image';
  if (mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || ext === 'docx') return 'docx';
  if (mime.startsWith('text/') || ['txt', 'md', 'csv', 'log'].includes(ext)) return 'text';
  return 'none';
}

/** The URL the panel embeds: the download route, asked to serve inline. */
export const viewUrl = (download: string) => `${download}${download.includes('?') ? '&' : '?'}view=1`;

/** A .docx as safe HTML. The download is fetched with the session cookie. */
export async function docxHtml(download: string): Promise<string> {
  const res = await fetch(download, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`Jira returned ${res.status}`);
  const buf = await res.arrayBuffer();
  const mammoth = await import('mammoth');
  const out = await mammoth.convertToHtml({ arrayBuffer: buf }, { ignoreEmptyParagraphs: true });
  return sanitize(out.value);
}

export async function textBody(download: string): Promise<string> {
  const res = await fetch(download, { credentials: 'same-origin' });
  if (!res.ok) throw new Error(`Jira returned ${res.status}`);
  return res.text();
}
