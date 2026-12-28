/**
 * Phase 4 reports: the owners' weekly summary, each cash holder's check, large
 * expenses, and the monthly PCA purchase and inventory summary.
 */
import { advanceBalances } from './advances';
import { deliveryResult, latestCashCounts, runChecks, setting } from './dashboard';
import { holderBalance, holderBalances } from './ledger';
import { addDays, workDays } from './loaders';
import { deliveryLoaderPay } from './reports';
import { stockSummary } from './stock';
import { daysBetween, manilaDate } from './time';
import { EXPENSE_CATEGORIES, live, type MoneyCategory, type MoneyEntry, type State } from './types';

/** Start of a Manila date as an ISO time. */
export function manilaStart(date: string): string {
  return new Date(`${date}T00:00:00+08:00`).toISOString();
}

/** The stock as the records stood at a moment: only what had happened by then. */
export function stockAt(state: State, iso: string) {
  const t = Date.parse(iso);
  const before = (s: string | null) => s != null && Date.parse(s) < t;
  return stockSummary({
    purchase: state.purchase.filter((p) => before(p.createdAt)),
    delivery: state.delivery.filter((d) => before(d.loadedAt)),
    drying: state.drying.filter((b) => before(b.doneAt)),
    stock_count: state.stock_count.filter((c) => before(c.acceptedAt)),
  });
}

/** Business cash as the entries stood at a moment. */
export function cashAt(state: Pick<State, 'money_entry'>, iso: string): number {
  const t = Date.parse(iso);
  let total = 0;
  for (const v of holderBalances(state.money_entry.filter((e) => Date.parse(e.date) < t)).values()) total += v;
  return total;
}

function inRange(iso: string, from: string, to: string): boolean {
  const t = Date.parse(iso);
  return t >= Date.parse(from) && t < Date.parse(to);
}

export interface WeeklySummary {
  weekStart: string;
  weekEnd: string;
  /** Buying. */
  purchases: number;
  boughtG: number;
  boughtNetG: number;
  paidFarmersCents: number;
  /** Copra cost per weighed kilo bought this week, hauling to the warehouse included. */
  buyCostPerKgCents: number | null;
  /** Selling. */
  deliveriesLoaded: number;
  loadedG: number;
  deliveriesSettled: number;
  receivedCents: number;
  /** Margin of the trucks settled this week (copra cost, trucking and loader pay taken off). */
  marginCents: number;
  /** Weight the buyers' scales came in under our loaded kilos, on settled trucks. */
  buyerShortG: number;
  /** Weight. */
  driedOffG: number;
  countDiffG: number;
  /** Stock and cash at the start and end of the week. */
  stockStartG: number;
  stockEndG: number;
  cashStartCents: number;
  cashEndCents: number;
  /** Costs. */
  loaderDays: number;
  loaderPayEarnedCents: number;
  haulingEarnedCents: number;
  truckingCents: number;
  expensesByCategory: { category: MoneyCategory; cents: number }[];
  /** Advances. */
  advancesGivenCents: number;
  advancesRepaidCents: number;
  interestReceivedCents: number;
  advancesOwedCents: number;
  advancesOverdue: number;
  /** Things to look at. */
  priceChanges: number;
  checksFailing: string[];
  largeExpenses: MoneyEntry[];
}

/**
 * The week in one page for the owners. Every number comes from entries, so
 * each can be traced back; the same figures for the week before are given
 * alongside on the screen.
 */
export function weeklySummary(state: State, weekStart: string, nowIso: string): WeeklySummary {
  const weekEnd = addDays(weekStart, 6);
  const from = manilaStart(weekStart);
  const to = manilaStart(addDays(weekStart, 7));
  const until = Date.parse(to) < Date.parse(nowIso) ? to : nowIso;

  const purchases = live(state.purchase).filter((p) => inRange(p.createdAt, from, until));
  const boughtG = purchases.reduce((s, p) => s + p.grossG, 0);
  const buyCost = purchases.reduce((s, p) => s + p.amountCents + p.haulCents, 0);

  const loaded = live(state.delivery).filter((d) => d.loadedAt && inRange(d.loadedAt, from, until));
  const settled = live(state.delivery).filter((d) => d.status === 'settled' && d.settledAt && inRange(d.settledAt, from, until));
  const stock = stockSummary(state);
  const loaderPay = deliveryLoaderPay(state);
  let marginCents = 0;
  let buyerShortG = 0;
  for (const d of settled) {
    const r = deliveryResult(d, stock, loaderPay);
    marginCents += r.marginCents ?? 0;
    buyerShortG += r.weightDiffG ?? 0;
  }

  const entries = live(state.money_entry).filter((e) => inRange(e.date, from, until));
  const sumCat = (cats: readonly MoneyCategory[]) => entries.filter((e) => cats.includes(e.category)).reduce((s, e) => s + e.amountCents, 0);
  const expenses = new Map<MoneyCategory, number>();
  for (const e of entries) if (EXPENSE_CATEGORIES.includes(e.category)) expenses.set(e.category, (expenses.get(e.category) ?? 0) + e.amountCents);

  let loaderDays = 0;
  let loaderPayEarnedCents = 0;
  for (const w of state.worker) {
    if (w.kind !== 'loader') continue;
    for (const d of workDays(state, w.id, weekStart, weekEnd)) {
      loaderDays++;
      loaderPayEarnedCents += d.rateCents;
    }
  }

  const repaid = live(state.advance_repayment).filter((r) => inRange(r.date, from, until)).reduce((s, r) => s + r.amountCents, 0);
  const interestUpTo = (iso: string) => interestReceivedBefore(state, iso);
  const balances = advanceBalances(state, nowIso);

  return {
    weekStart,
    weekEnd,
    purchases: purchases.length,
    boughtG,
    boughtNetG: purchases.reduce((s, p) => s + p.netG, 0),
    paidFarmersCents: sumCat(['farmer_payment']),
    buyCostPerKgCents: boughtG ? Math.round((buyCost * 1000) / boughtG) : null,
    deliveriesLoaded: loaded.length,
    loadedG: loaded.reduce((s, d) => s + (d.loadedG ?? 0), 0),
    deliveriesSettled: settled.length,
    receivedCents: settled.reduce((s, d) => s + (d.receivedCents ?? 0), 0),
    marginCents,
    buyerShortG,
    driedOffG: -live(state.drying)
      .filter((b) => b.doneAt && b.outG != null && inRange(b.doneAt, from, until))
      .reduce((s, b) => s + (b.outG! - b.inG), 0),
    countDiffG: live(state.stock_count)
      .filter((c) => c.acceptedAt && inRange(c.countedAt, from, until))
      .reduce((s, c) => s + (c.countedG - c.systemG), 0),
    stockStartG: stockAt(state, from).onHandG,
    stockEndG: stockAt(state, until).onHandG,
    cashStartCents: cashAt(state, from),
    cashEndCents: cashAt(state, until),
    loaderDays,
    loaderPayEarnedCents,
    haulingEarnedCents: purchases.reduce((s, p) => s + p.haulCents, 0),
    truckingCents: loaded.reduce((s, d) => s + d.haulingCents, 0),
    expensesByCategory: [...expenses.entries()].map(([category, cents]) => ({ category, cents })).sort((a, b) => b.cents - a.cents),
    advancesGivenCents: sumCat(['farmer_advance', 'worker_advance']),
    advancesRepaidCents: repaid,
    interestReceivedCents: interestUpTo(until) - interestUpTo(from),
    advancesOwedCents: balances.reduce((s, b) => s + Math.max(0, b.balanceCents), 0),
    advancesOverdue: balances.filter((b) => b.overdue).length,
    priceChanges: state.price_change.filter((c) => inRange(c.effectiveAt, from, until)).length,
    checksFailing: runChecks(state, nowIso)
      .filter((c) => !c.ok)
      .map((c) => c.id),
    largeExpenses: largeExpenses(state, from, until),
  };
}

/** Interest received before a moment (repayments go to interest first). */
export function interestReceivedBefore(state: Pick<State, 'advance' | 'advance_repayment'>, iso: string): number {
  const t = Date.parse(iso);
  const repayments = state.advance_repayment.filter((r) => Date.parse(r.date) < t);
  return advanceBalances({ advance: state.advance, advance_repayment: repayments }, iso).reduce((s, b) => s + b.interestPaidCents, 0);
}

/** Costs at or above the owners' "large expense" amount between two moments. */
export function largeExpenses(state: State, from: string, to: string): MoneyEntry[] {
  const limit = setting(state, 'large_expense_cents');
  if (!limit) return [];
  return live(state.money_entry)
    .filter((e) => inRange(e.date, from, to))
    .filter((e) => e.fromHolder && !e.toHolder && (EXPENSE_CATEGORIES.includes(e.category) || e.category === 'hauling'))
    .filter((e) => e.amountCents >= limit)
    .sort((a, b) => b.date.localeCompare(a.date));
}

export interface HandlerCash {
  holderId: string;
  /** What the entries say this person holds now. */
  expectedCents: number;
  lastCountAt: string | null;
  /** Counted − expected at the last count (recomputed with entries that synced later). */
  lastCountDiffCents: number | null;
  /** Whole days since the last count, or null if never counted. */
  daysSinceCount: number | null;
  /** Holds cash and has not counted it for longer than the owners allow. */
  countDue: boolean;
}

/** Each person who holds business cash: what they should hold and when they last counted it. */
export function handlerCash(state: State, nowIso: string): HandlerCash[] {
  const latest = new Map(latestCashCounts(state).map((c) => [c.holderId, c]));
  const every = setting(state, 'cash_count_days');
  const today = manilaDate(nowIso);
  const ids = new Set<string>([...holderBalances(state.money_entry).keys(), ...latest.keys()]);
  return [...ids]
    .map((holderId) => {
      const expectedCents = holderBalance(state.money_entry, holderId);
      const c = latest.get(holderId) ?? null;
      const daysSinceCount = c ? daysBetween(manilaDate(c.countedAt), today) : null;
      return {
        holderId,
        expectedCents,
        lastCountAt: c?.countedAt ?? null,
        lastCountDiffCents: c ? c.countedCents - holderBalance(state.money_entry, holderId, c.countedAt) : null,
        daysSinceCount,
        countDue: every > 0 && expectedCents > 0 && (daysSinceCount == null || daysSinceCount > every),
      };
    })
    .sort((a, b) => b.expectedCents - a.expectedCents);
}

export interface PcaSummary {
  month: string;
  purchases: number;
  farmers: number;
  boughtG: number;
  boughtNetG: number;
  /** Weighted by weighed kilos. */
  avgMoistureTenths: number | null;
  amountCents: number;
  /** Average price paid per net kilo (at 6% moisture). */
  avgPriceCentsPerKg: number | null;
  deliveries: number;
  deliveredG: number;
  byBuyer: { buyerId: string; deliveries: number; loadedG: number; buyerNetG: number }[];
  stockStartG: number;
  stockEndG: number;
  driedOffG: number;
  countDiffG: number;
}

/**
 * Purchase and inventory summary for a month, the figures PCA asks traders and
 * buying stations to declare. The registration number is written on the
 * printed copy by hand until it is known.
 */
export function pcaSummary(state: State, month: string, nowIso: string): PcaSummary {
  const [y, m] = month.split('-').map(Number) as [number, number];
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  const from = manilaStart(`${month}-01`);
  const toFull = manilaStart(`${next}-01`);
  const to = Date.parse(toFull) < Date.parse(nowIso) ? toFull : nowIso;
  const purchases = live(state.purchase).filter((p) => inRange(p.createdAt, from, toFull));
  const boughtG = purchases.reduce((s, p) => s + p.grossG, 0);
  const boughtNetG = purchases.reduce((s, p) => s + p.netG, 0);
  const amountCents = purchases.reduce((s, p) => s + p.amountCents, 0);
  const loaded = live(state.delivery).filter((d) => d.loadedAt && inRange(d.loadedAt, from, toFull));
  const byBuyer = new Map<string, { buyerId: string; deliveries: number; loadedG: number; buyerNetG: number }>();
  for (const d of loaded) {
    const row = byBuyer.get(d.buyerId) ?? { buyerId: d.buyerId, deliveries: 0, loadedG: 0, buyerNetG: 0 };
    row.deliveries++;
    row.loadedG += d.loadedG ?? 0;
    row.buyerNetG += d.buyerNetG ?? 0;
    byBuyer.set(d.buyerId, row);
  }
  return {
    month,
    purchases: purchases.length,
    farmers: new Set(purchases.map((p) => p.farmerId)).size,
    boughtG,
    boughtNetG,
    avgMoistureTenths: boughtG ? Math.round(purchases.reduce((s, p) => s + p.grossG * p.moistureTenths, 0) / boughtG) : null,
    amountCents,
    avgPriceCentsPerKg: boughtNetG ? Math.round((amountCents * 1000) / boughtNetG) : null,
    deliveries: loaded.length,
    deliveredG: loaded.reduce((s, d) => s + (d.loadedG ?? 0), 0),
    byBuyer: [...byBuyer.values()].sort((a, b) => b.loadedG - a.loadedG),
    stockStartG: stockAt(state, from).onHandG,
    stockEndG: stockAt(state, to).onHandG,
    driedOffG: -live(state.drying)
      .filter((b) => b.doneAt && b.outG != null && inRange(b.doneAt, from, toFull))
      .reduce((s, b) => s + (b.outG! - b.inG), 0),
    countDiffG: live(state.stock_count)
      .filter((c) => c.acceptedAt && inRange(c.countedAt, from, toFull))
      .reduce((s, c) => s + (c.countedG - c.systemG), 0),
  };
}
