/**
 * A plain name for a phone or tablet from the browser's user agent text,
 * like "iPhone" or "Android phone". Older phones were saved with the whole
 * user agent as their name; this reads those too.
 */
export function deviceKind(text: string | null | undefined): string {
  const ua = text ?? '';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return /Mobile/i.test(ua) ? 'Android phone' : 'Android tablet';
  if (/Macintosh/i.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1 && text === navigator.userAgent) return 'iPad';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows computer';
  if (/CrOS/i.test(ua)) return 'Chromebook';
  if (/Linux/i.test(ua)) return 'Computer';
  return ua.trim() ? ua.trim().slice(0, 40) : 'Phone';
}

/** Short date like "Dec 28", or "Dec 28, 2025" in another year. */
export function shortDate(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', timeZone: 'Asia/Manila' };
  const year = (x: Date) => x.toLocaleDateString('en-US', { year: 'numeric', timeZone: 'Asia/Manila' });
  if (year(d) !== year(now)) opts.year = 'numeric';
  return d.toLocaleDateString('en-US', opts);
}
