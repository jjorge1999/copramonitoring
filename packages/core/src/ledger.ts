import { live, type MoneyEntry, type State } from './types';

/**
 * Cash each holder should have, from the money entries alone.
 * `until` (ISO) limits the sum to entries dated at or before it.
 */
export function holderBalances(entries: readonly MoneyEntry[], until?: string): Map<string, number> {
  const out = new Map<string, number>();
  const limit = until ? Date.parse(until) : Infinity;
  for (const e of live(entries)) {
    if (Date.parse(e.date) > limit) continue;
    if (e.toHolder) out.set(e.toHolder, (out.get(e.toHolder) ?? 0) + e.amountCents);
    if (e.fromHolder) out.set(e.fromHolder, (out.get(e.fromHolder) ?? 0) - e.amountCents);
  }
  return out;
}

export function holderBalance(entries: readonly MoneyEntry[], holderId: string, until?: string): number {
  return holderBalances(entries, until).get(holderId) ?? 0;
}

/** Money that came into the business from outside, and money that left it. */
export function outsideFlows(entries: readonly MoneyEntry[]): { inCents: number; outCents: number } {
  let inCents = 0;
  let outCents = 0;
  for (const e of live(entries)) {
    if (!e.fromHolder && e.toHolder) inCents += e.amountCents;
    if (e.fromHolder && !e.toHolder) outCents += e.amountCents;
  }
  return { inCents, outCents };
}

/** Total business cash: the sum of every holder's cash. */
export function cashOnHand(state: Pick<State, 'money_entry'>): number {
  let total = 0;
  for (const v of holderBalances(state.money_entry).values()) total += v;
  return total;
}

export interface LedgerLine {
  entry: MoneyEntry;
  /** Business cash after this entry. */
  runningCents: number;
  /** +amount for money in, −amount for money out, 0 for a hand-over between holders. */
  effectCents: number;
}

/** Cash book: entries oldest first with the running business balance. */
export function cashBook(entries: readonly MoneyEntry[]): LedgerLine[] {
  const sorted = [...live(entries)].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  let running = 0;
  return sorted.map((entry) => {
    const effect = !entry.fromHolder && entry.toHolder ? entry.amountCents : entry.fromHolder && !entry.toHolder ? -entry.amountCents : 0;
    running += effect;
    return { entry, runningCents: running, effectCents: effect };
  });
}

/** Totals per category for entries dated within [from, to) (ISO), money in positive and out negative. */
export function totalsByCategory(entries: readonly MoneyEntry[], from?: string, to?: string): Map<string, number> {
  const out = new Map<string, number>();
  const lo = from ? Date.parse(from) : -Infinity;
  const hi = to ? Date.parse(to) : Infinity;
  for (const e of live(entries)) {
    const t = Date.parse(e.date);
    if (t < lo || t >= hi) continue;
    const effect = !e.fromHolder && e.toHolder ? e.amountCents : e.fromHolder && !e.toHolder ? -e.amountCents : 0;
    if (effect === 0) continue;
    out.set(e.category, (out.get(e.category) ?? 0) + effect);
  }
  return out;
}
