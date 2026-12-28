import { live, type PriceChange, type State } from './types';

function latest(changes: readonly PriceChange[], at?: string): PriceChange | null {
  const limit = at ? Date.parse(at) : Infinity;
  let best: PriceChange | null = null;
  for (const c of changes) {
    const t = Date.parse(c.effectiveAt);
    if (t > limit) continue;
    if (!best || t > Date.parse(best.effectiveAt) || (t === Date.parse(best.effectiveAt) && c.id > best.id)) best = c;
  }
  return best;
}

/** Buying price (centavos per net kilo at 6%) in effect at `at`, or now. */
export function buyPriceAt(state: Pick<State, 'price_change'>, at?: string): PriceChange | null {
  return latest(
    state.price_change.filter((c) => c.type === 'buy'),
    at,
  );
}

/** Latest selling price for a buyer, or across all buyers when none is given. */
export function sellPrice(state: Pick<State, 'price_change' | 'delivery'>, buyerId?: string): { centsPerKg: number; at: string } | null {
  const fromLog = latest(state.price_change.filter((c) => c.type === 'sell' && (!buyerId || c.buyerId === buyerId)));
  let best = fromLog ? { centsPerKg: fromLog.centsPerKg, at: fromLog.effectiveAt } : null;
  for (const d of live(state.delivery)) {
    if (d.status !== 'settled' || !d.settledAt || d.priceCentsPerKg == null) continue;
    if (buyerId && d.buyerId !== buyerId) continue;
    if (!best || Date.parse(d.settledAt) > Date.parse(best.at)) best = { centsPerKg: d.priceCentsPerKg, at: d.settledAt };
  }
  return best;
}

/** Buying price history, newest first. */
export function buyPriceHistory(state: Pick<State, 'price_change'>): PriceChange[] {
  return state.price_change
    .filter((c) => c.type === 'buy')
    .sort((a, b) => Date.parse(b.effectiveAt) - Date.parse(a.effectiveAt));
}
