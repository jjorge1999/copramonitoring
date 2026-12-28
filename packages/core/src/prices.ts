import { live, type PriceChange, type PurchaseMode, type State } from './types';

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

/** The default buying price (delivered to the warehouse, per net kilo at 6%) in effect at `at`, or now. */
export function buyPriceAt(state: Pick<State, 'price_change'>, at?: string): PriceChange | null {
  return latest(
    state.price_change.filter((c) => c.type === 'buy' && !c.farmerId),
    at,
  );
}

/** A price agreed with one farmer for one way of buying, if any. */
export function farmerPriceAt(state: Pick<State, 'price_change'>, farmerId: string, mode: PurchaseMode, at?: string): PriceChange | null {
  return latest(
    state.price_change.filter((c) => c.type === 'buy' && c.farmerId === farmerId && c.mode === mode),
    at,
  );
}

export interface PriceFor {
  centsPerKg: number;
  /** 'farmer': this farmer's own price; 'default': the default delivered price. */
  source: 'farmer' | 'default';
}

/**
 * The price to pay a farmer. Prices differ by farmer and by whether the copra
 * is picked up (hauling costs) or delivered to the warehouse. Each farmer keeps
 * their own pickup and delivered price. With no delivered price of their own,
 * the default buying price applies. A pickup price has no default: it is asked
 * once and then remembered (null until then).
 */
export function priceFor(state: Pick<State, 'price_change'>, farmerId: string, mode: PurchaseMode, at?: string): PriceFor | null {
  const own = farmerPriceAt(state, farmerId, mode, at);
  if (own) return { centsPerKg: own.centsPerKg, source: 'farmer' };
  if (mode === 'pickup') return null;
  const def = buyPriceAt(state, at);
  return def ? { centsPerKg: def.centsPerKg, source: 'default' } : null;
}

/** Every price change for one farmer, newest first: who set what, when. */
export function farmerPriceHistory(state: Pick<State, 'price_change'>, farmerId: string): PriceChange[] {
  return state.price_change
    .filter((c) => c.type === 'buy' && c.farmerId === farmerId)
    .sort((a, b) => Date.parse(b.effectiveAt) - Date.parse(a.effectiveAt));
}

/** How this farmer usually sells: the way of their latest purchase, or delivered. */
export function usualMode(state: Pick<State, 'purchase'>, farmerId: string): PurchaseMode {
  let best: { at: string; mode: PurchaseMode } | null = null;
  for (const p of live(state.purchase)) {
    if (p.farmerId === farmerId && (!best || p.createdAt > best.at)) best = { at: p.createdAt, mode: p.mode };
  }
  return best?.mode ?? 'delivered';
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

/** Default buying price history, newest first. */
export function buyPriceHistory(state: Pick<State, 'price_change'>): PriceChange[] {
  return state.price_change
    .filter((c) => c.type === 'buy' && !c.farmerId)
    .sort((a, b) => Date.parse(b.effectiveAt) - Date.parse(a.effectiveAt));
}

export interface ModeTotals {
  mode: PurchaseMode;
  purchases: number;
  grossG: number;
  netG: number;
  /** Paid to farmers. */
  amountCents: number;
  /** Hauling pay for these purchases. */
  haulCents: number;
  /** (Paid to farmers + hauling) per net kilo: what a kilo really cost. */
  costPerNetKgCents: number | null;
  /** Paid to farmers per net kilo. */
  pricePerNetKgCents: number | null;
}

/** Pickup against delivered: kilos, money and real cost per kilo, for purchases since `from` (ISO), or all. */
export function buyingByMode(state: Pick<State, 'purchase'>, from?: string): ModeTotals[] {
  const lo = from ? Date.parse(from) : -Infinity;
  return (['delivered', 'pickup'] as const).map((mode) => {
    const rows = live(state.purchase).filter((p) => p.mode === mode && Date.parse(p.createdAt) >= lo);
    const netG = rows.reduce((s, p) => s + p.netG, 0);
    const amountCents = rows.reduce((s, p) => s + p.amountCents, 0);
    const haulCents = rows.reduce((s, p) => s + p.haulCents, 0);
    return {
      mode,
      purchases: rows.length,
      grossG: rows.reduce((s, p) => s + p.grossG, 0),
      netG,
      amountCents,
      haulCents,
      costPerNetKgCents: netG ? Math.round(((amountCents + haulCents) * 1000) / netG) : null,
      pricePerNetKgCents: netG ? Math.round((amountCents * 1000) / netG) : null,
    };
  });
}

export interface FarmerPrices {
  farmerId: string;
  deliveredCents: number | null;
  pickupCents: number | null;
  /** True when this farmer has a price of their own (not the default). */
  ownPrice: boolean;
  usual: PurchaseMode;
  purchases: number;
  grossG: number;
  /** Paid per net kilo on average. */
  avgPaidPerNetKgCents: number | null;
  /** This farmer's delivered price minus the default price. */
  vsDefaultCents: number | null;
}

/** Each farmer's current prices and what they were actually paid, most kilos first. */
export function farmerPrices(state: State, at: string): FarmerPrices[] {
  const def = buyPriceAt(state, at);
  return state.farmer
    .map((f) => {
      const rows = live(state.purchase).filter((p) => p.farmerId === f.id);
      const netG = rows.reduce((s, p) => s + p.netG, 0);
      const amount = rows.reduce((s, p) => s + p.amountCents, 0);
      const delivered = priceFor(state, f.id, 'delivered', at);
      const pickup = priceFor(state, f.id, 'pickup', at);
      return {
        farmerId: f.id,
        deliveredCents: delivered?.centsPerKg ?? null,
        pickupCents: pickup?.centsPerKg ?? null,
        ownPrice: delivered?.source === 'farmer' || pickup?.source === 'farmer',
        usual: usualMode(state, f.id),
        purchases: rows.length,
        grossG: rows.reduce((s, p) => s + p.grossG, 0),
        avgPaidPerNetKgCents: netG ? Math.round((amount * 1000) / netG) : null,
        vsDefaultCents: delivered && def ? delivered.centsPerKg - def.centsPerKg : null,
      };
    })
    .sort((a, b) => b.grossG - a.grossG);
}
