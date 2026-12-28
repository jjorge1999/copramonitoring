import type { PayType } from '@copra/core';
import type { Key } from './dict';
import { perKg, pesos } from './format';
import type { I18n } from './i18n';

/** How a rate reads: "₱500.00 a day", "₱150.00 a truck", "₱0.10 a kilo loaded", "₱0.20/kg" for hauling. */
export function rateText(i18n: I18n, r: { payType: PayType; rateCents: number }): string {
  if (r.payType === 'per_kg') return perKg(r.rateCents);
  const rate = r.payType === 'per_kg_loaded' ? perKg(r.rateCents).replace(/\/.*$/, '') : pesos(r.rateCents);
  return i18n.t(`rate.${r.payType}` as Key, { rate });
}

/** The amount in the words a worker agrees to: the words already say per day, per truck or per kilo. */
export function acceptRate(r: { payType: PayType; rateCents: number }): string {
  return r.payType === 'per_kg' ? perKg(r.rateCents) : pesos(r.rateCents);
}

/** The words a worker agrees to with their finger signature. */
export function acceptKey(payType: PayType): Key {
  return `workers.accept_${payType === 'per_kg' ? 'kg' : payType === 'daily' ? 'day' : payType}` as Key;
}

/** The question for a rate, by scheme. */
export function rateQuestionKey(payType: PayType): Key {
  return payType === 'per_kg' ? 'workers.rate_kg' : payType === 'daily' ? 'workers.rate_day' : (`workers.q_${payType}` as Key);
}
