/**
 * All stored numbers are integers so sums never drift:
 *  - money in centavos (₱1.00 = 100)
 *  - weight in grams (1 kg = 1000)
 *  - moisture in tenths of a percent (12.5% = 125)
 *  - deduction rates in basis points (3.1% = 310)
 */

export function kgToG(kg: number): number {
  return Math.round(kg * 1000);
}

export function gToKg(g: number): number {
  return g / 1000;
}

export function pesosToCents(pesos: number): number {
  return Math.round(pesos * 100);
}

export function centsToPesos(cents: number): number {
  return cents / 100;
}

export function pctToTenths(pct: number): number {
  return Math.round(pct * 10);
}

export function tenthsToPct(tenths: number): number {
  return tenths / 10;
}

/** Peso amount for a weight at a price per kilo, rounded to the centavo. */
export function amountFor(grams: number, centsPerKg: number): number {
  return Math.round((grams * centsPerKg) / 1000);
}

/** "₱18,540.00" style, always two decimals, with a minus sign when negative. */
export function formatPesos(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  return `${sign}₱${whole.toLocaleString('en-US')}.${frac}`;
}

/** "1,234.5 kg" style, at most one decimal. */
export function formatKg(grams: number): string {
  // + 0 turns -0 into 0, so nothing ever reads "-0 kg".
  const kg = Math.round(grams / 100) / 10 + 0;
  return `${kg.toLocaleString('en-US', { maximumFractionDigits: 1 })} kg`;
}

/**
 * A weight to show, not to type: under a tonne in kilos ("850 kg"), from
 * 1,000 kg up in tonnes ("12.53 t", 1 t = 1,000 kg), so big stock and
 * totals stay readable. Buying, tickets, statements and receipts keep kilos.
 */
export function formatWeight(grams: number): string {
  if (Math.abs(grams) < 1_000_000) return formatKg(grams);
  const t = Math.round(grams / 10_000) / 100 + 0;
  return `${t.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} t`;
}

export function formatPct(tenths: number): string {
  return `${(tenths / 10).toFixed(1)}%`;
}
