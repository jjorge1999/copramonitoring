import { formatKg, formatPct, formatPesos, formatWeight } from '@copra/core';

export const pesos = formatPesos;
export const kg = formatKg;
/** Kilos under a tonne, tonnes from 1,000 kg up: for dashboards and summaries. */
export const weight = formatWeight;
export const pct = formatPct;

/** "₱45.00/kg" from centavos per kilo. */
export function perKg(cents: number): string {
  return `${formatPesos(cents)}/kg`;
}

const dateFmt = new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric' });
const timeFmt = new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' });
const dateTimeFmt = new Intl.DateTimeFormat('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function date(isoOrDate: string): string {
  return dateFmt.format(new Date(isoOrDate.length === 10 ? `${isoOrDate}T12:00:00+08:00` : isoOrDate));
}

export function time(iso: string): string {
  return timeFmt.format(new Date(iso));
}

export function dateTime(iso: string): string {
  return dateTimeFmt.format(new Date(iso));
}

/** Today in Manila as YYYY-MM-DD, plus `days`. */
export function manilaDay(days = 0): string {
  return new Date(Date.now() + 8 * 3600_000 + days * 86400_000).toISOString().slice(0, 10);
}

/** Read a typed number the way people write it: "1,250.5" or "1250,5". */
export function parseNumber(text: string): number | null {
  const t = text.trim().replace(/[₱\s]/g, '');
  if (!t) return null;
  const normal = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(normal)) return null;
  const n = Number(normal);
  return Number.isFinite(n) ? n : null;
}
