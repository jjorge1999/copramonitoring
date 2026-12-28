/**
 * The plain-words changelog (docs/WHATS-NEW.md, served as /WHATS-NEW.md) turned
 * into sections for the What's new screen. Only a little Markdown is used
 * there: "## " headings, "- " points, **bold**, and plain lines.
 */
export interface NewsSection {
  title: string;
  items: { lead: string; text: string }[];
  /** Plain lines under the heading. */
  notes: string[];
}

export function parseWhatsNew(md: string): NewsSection[] {
  const out: NewsSection[] = [];
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('## ')) out.push({ title: line.slice(3).trim(), items: [], notes: [] });
    else if (!out.length || !line || line.startsWith('# ')) continue;
    else if (line.startsWith('- ')) {
      const m = /^- \*\*(.+?)\*\*\s*(.*)$/.exec(line);
      out[out.length - 1]!.items.push(m ? { lead: m[1]!, text: m[2]! } : { lead: '', text: line.slice(2) });
    } else out[out.length - 1]!.notes.push(line);
  }
  return out;
}

/** A short fingerprint of the newest section, to show its note once per change. */
export function newsVersion(sections: NewsSection[]): string {
  const s = sections.find((x) => x.items.length) ;
  if (!s) return '';
  const text = s.title + s.items.map((i) => i.lead + i.text).join('|');
  let h = 0;
  for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
  return String(h >>> 0);
}

export const NEWS_SEEN_KEY = 'copra-news-seen';
