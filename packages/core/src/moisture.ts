/**
 * Copra moisture weight deduction (PCA Administrative Order 02-03, 2003).
 *
 * Base is 6.0% moisture (resecada): no deduction. 14.0% and above is not
 * merchantable and must be rejected. Below 6% is discounted slightly.
 *
 * IMPORTANT: the official AO 02-03 "Table 1" gives a deduction for every 0.1%.
 * That table is not published online; only the anchor rows below were found.
 * Between anchors the deduction is interpolated in a straight line and marked
 * `provisional`. Replace ANCHORS with the full official table (one row per
 * 0.1%) before relying on it for payments; the rest of the app needs no change.
 */

export const BASE_MOISTURE_TENTHS = 60;
export const REJECT_MOISTURE_TENTHS = 140;
export const MIN_TABLE_MOISTURE_TENTHS = 50;

/** [moisture tenths of %, deduction basis points] */
export const ANCHORS: ReadonlyArray<readonly [number, number]> = [
  [50, 200],
  [60, 0],
  [70, 100],
  [80, 200],
  [90, 310],
  [100, 470],
  [110, 580],
  [120, 800],
  [130, 900],
  [139, 1080],
];

export interface MoistureDeduction {
  /** Deduction in basis points (310 = 3.1%). */
  bp: number;
  /** True when the copra must be rejected (14% and above). */
  reject: boolean;
  /** True when the value came from interpolation, not an official table row. */
  provisional: boolean;
  /** True when the moisture is below the lowest row in the table (5.0%). */
  belowTable: boolean;
}

export function moistureDeduction(moistureTenths: number): MoistureDeduction {
  if (!Number.isInteger(moistureTenths) || moistureTenths < 0 || moistureTenths > 1000) {
    throw new Error('moisture out of range');
  }
  if (moistureTenths >= REJECT_MOISTURE_TENTHS) {
    return { bp: 0, reject: true, provisional: false, belowTable: false };
  }
  if (moistureTenths <= MIN_TABLE_MOISTURE_TENTHS) {
    return {
      bp: ANCHORS[0]![1],
      reject: false,
      provisional: moistureTenths < MIN_TABLE_MOISTURE_TENTHS,
      belowTable: moistureTenths < MIN_TABLE_MOISTURE_TENTHS,
    };
  }
  const last = ANCHORS[ANCHORS.length - 1]!;
  if (moistureTenths >= last[0]) {
    return { bp: last[1], reject: false, provisional: moistureTenths !== last[0], belowTable: false };
  }
  for (let i = 0; i < ANCHORS.length - 1; i++) {
    const [m0, d0] = ANCHORS[i]!;
    const [m1, d1] = ANCHORS[i + 1]!;
    if (moistureTenths === m0) return { bp: d0, reject: false, provisional: false, belowTable: false };
    if (moistureTenths > m0 && moistureTenths < m1) {
      const bp = Math.round(d0 + ((d1 - d0) * (moistureTenths - m0)) / (m1 - m0));
      return { bp, reject: false, provisional: true, belowTable: false };
    }
  }
  // Unreachable: every value between the first and last anchor is covered.
  throw new Error('moisture table gap');
}

/** Grams taken off for moisture, rounded to the gram. */
export function deductionGrams(grossG: number, bp: number): number {
  return Math.round((grossG * bp) / 10000);
}

/**
 * Weight copra should have after its moisture changes from `fromTenths` to
 * `toTenths`. The dry matter does not change, only the water does.
 * Example: 1,000 kg at 12% dried to 6% → about 936 kg.
 */
export function weightAfterMoistureChange(grams: number, fromTenths: number, toTenths: number): number {
  return Math.round((grams * (1000 - fromTenths)) / (1000 - toTenths));
}
