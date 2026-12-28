/** The business runs on Philippine time (UTC+8, no daylight saving). */
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;

/** "2026-12-28" for an ISO timestamp, in Manila time. */
export function manilaDate(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) throw new Error('bad timestamp');
  return new Date(t + MANILA_OFFSET_MS).toISOString().slice(0, 10);
}

/** "2026-12" for an ISO timestamp, in Manila time. */
export function manilaMonth(iso: string): string {
  return manilaDate(iso).slice(0, 7);
}

/** The month before "2026-01" is "2025-12". */
export function previousMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number];
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

/** Whole days from date a to date b ("YYYY-MM-DD"), b minus a. */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

export function isDateString(s: unknown): s is string {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
}

export function isIsoTime(s: unknown): s is string {
  return typeof s === 'string' && s.length >= 20 && s.length <= 40 && !Number.isNaN(Date.parse(s));
}
