import { advanceBalances, advancesOwed, interestReceived } from './advances';
import { missingTimeOuts } from './loaders';
import { countResult, deliveryLoaderPay, openStockCount } from './reports';
import { handlerCash, largeExpenses } from './summary';
import { cashOnHand, holderBalance, holderBalances, outsideFlows } from './ledger';
import { weightAfterMoistureChange } from './moisture';
import { buyingByMode, buyPriceAt, priceFor, sellPrice } from './prices';
import { stockSummary, type StockSummary } from './stock';
import { daysBetween, manilaDate, manilaMonth, previousMonth } from './time';
import { EXPENSE_CATEGORIES, live, SETTING_DEFAULTS, type Delivery, type SettingKey, type State } from './types';
import { workerPay } from './workers';

export function setting(state: Pick<State, 'setting'>, key: SettingKey): number {
  const row = state.setting.find((s) => s.key === key);
  const n = row ? Number(row.value) : NaN;
  return Number.isFinite(n) ? n : SETTING_DEFAULTS[key];
}

export interface BigNumbers {
  cashCents: number;
  stockG: number;
  advancesOwedCents: number;
  profitThisMonthCents: number;
}

/** The four numbers on the home screen. */
export function bigNumbers(state: State, nowIso: string): BigNumbers {
  return {
    cashCents: cashOnHand(state),
    stockG: stockSummary(state).onHandG,
    advancesOwedCents: advancesOwed(state, nowIso),
    profitThisMonthCents: monthProfit(state, manilaMonth(nowIso)).profitCents,
  };
}

export interface DeliveryResult {
  delivery: Delivery;
  costCents: number;
  /** Kilos loaded − buyer's weighed kilos. */
  weightDiffG: number | null;
  /** Weight difference as tenths of % of kilos loaded. */
  weightDiffTenths: number | null;
  /** What the buyer's scale should read if only moisture changed. */
  expectedBuyerG: number | null;
  /** Weight that drying (moisture) does not explain; positive means missing. */
  unexplainedG: number | null;
  /** Pay of the loaders who loaded this truck (their day rate, shared across the trucks they loaded that day). */
  loaderPayCents: number;
  /** Buyer's payment − copra cost − trucking to the buyer − loader pay. */
  marginCents: number | null;
  /** Margin per buyer's net kilo. */
  marginPerKgCents: number | null;
  /** Amount received − what the buyer's own numbers say is due. */
  paymentDiffCents: number | null;
}

export function deliveryResult(d: Delivery, stock: StockSummary, loaderPay?: Map<string, number>): DeliveryResult {
  const cost = stock.deliveryCosts.get(d.id);
  const costCents = cost?.costCents ?? 0;
  const loaderPayCents = loaderPay?.get(d.id) ?? 0;
  const base: DeliveryResult = {
    delivery: d,
    costCents,
    loaderPayCents,
    weightDiffG: null,
    weightDiffTenths: null,
    expectedBuyerG: null,
    unexplainedG: null,
    marginCents: null,
    marginPerKgCents: null,
    paymentDiffCents: null,
  };
  if (d.status !== 'settled' || d.loadedG == null || d.buyerGrossG == null) return base;
  const weightDiffG = d.loadedG - d.buyerGrossG;
  const expectedBuyerG =
    cost && d.buyerMoistureTenths != null ? weightAfterMoistureChange(d.loadedG, cost.avgMoistureTenths, d.buyerMoistureTenths) : null;
  const received = d.receivedCents ?? 0;
  const marginCents = received - costCents - d.haulingCents - loaderPayCents;
  return {
    ...base,
    weightDiffG,
    weightDiffTenths: d.loadedG > 0 ? Math.round((weightDiffG * 1000) / d.loadedG) : null,
    expectedBuyerG,
    unexplainedG: expectedBuyerG != null ? expectedBuyerG - d.buyerGrossG : null,
    marginCents,
    marginPerKgCents: d.buyerNetG ? Math.round((marginCents * 1000) / d.buyerNetG) : null,
    paymentDiffCents: d.expectedCents != null ? received - d.expectedCents : null,
  };
}

export interface MonthProfit {
  month: string;
  deliveries: number;
  salesCents: number;
  /** Cost of the copra on the trucks settled this month, hauling to the warehouse included. */
  copraCostCents: number;
  /** Trucking to the buyer for those deliveries. */
  haulingCents: number;
  /** Daily loader pay paid this month. */
  loaderPayCents: number;
  /** Drying, fuel, supplies and other costs paid this month. */
  expensesCents: number;
  /** Interest on advances received this month (repayments go to interest first). */
  interestCents: number;
  profitCents: number;
}

/**
 * Profit for a month (Manila time): sales on deliveries settled that month,
 * minus what that copra cost, the trucking for those deliveries, loader pay
 * and other expenses paid that month.
 */
export function monthProfit(state: State, month: string): MonthProfit {
  const stock = stockSummary(state);
  let deliveries = 0;
  let salesCents = 0;
  let copraCostCents = 0;
  let haulingCents = 0;
  for (const d of live(state.delivery)) {
    if (d.status !== 'settled' || !d.settledAt || manilaMonth(d.settledAt) !== month) continue;
    deliveries++;
    salesCents += d.receivedCents ?? 0;
    copraCostCents += stock.deliveryCosts.get(d.id)?.costCents ?? 0;
    haulingCents += d.haulingCents;
  }
  const loaders = new Set(state.worker.filter((w) => w.kind === 'loader').map((w) => w.id));
  let expensesCents = 0;
  let loaderPayCents = 0;
  for (const e of live(state.money_entry)) {
    if (manilaMonth(e.date) !== month) continue;
    if (EXPENSE_CATEGORIES.includes(e.category)) expensesCents += e.amountCents;
    // Hauler pay is already inside the copra cost, so only loader pay counts here.
    if (e.category === 'worker_pay' && e.linkId && loaders.has(e.linkId)) loaderPayCents += e.amountCents;
  }
  // Advance taken off a loader's pay is pay too.
  const payEntries = new Map(live(state.money_entry).filter((e) => e.category === 'worker_pay').map((e) => [e.id, e]));
  for (const r of live(state.advance_repayment)) {
    const e = r.moneyEntryId ? payEntries.get(r.moneyEntryId) : undefined;
    if (e && e.linkId && loaders.has(e.linkId) && manilaMonth(e.date) === month) loaderPayCents += r.amountCents;
  }
  // Loader payslips paid this month (gross: cash plus advance taken off).
  for (const p of live(state.payslip)) if (loaders.has(p.workerId) && manilaMonth(p.createdAt) === month) loaderPayCents += p.grossCents;
  const interestCents = interestReceived(state, month);
  return {
    month,
    deliveries,
    salesCents,
    copraCostCents,
    haulingCents,
    loaderPayCents,
    expensesCents,
    interestCents,
    profitCents: salesCents - copraCostCents - haulingCents - loaderPayCents - expensesCents + interestCents,
  };
}

export type Dot = 'green' | 'amber' | 'red' | 'none';

export interface Health {
  key: string;
  value: number | null;
  unit: 'cents' | 'grams' | 'days' | 'tenths' | 'cents_per_kg';
  dot: Dot;
}

/** The indicators one tap below the four big numbers. Thresholds are starting points from the plan. */
export function healthIndicators(state: State, nowIso: string): Health[] {
  const stock = stockSummary(state);
  const today = manilaDate(nowIso);
  const truckloadG = setting(state, 'truckload_kg') * 1000;
  const out: Health[] = [];

  // Money tied up in stock, by truckloads waiting.
  const scheduled = live(state.delivery).some((d) => d.status === 'planned');
  let dot: Dot = 'none';
  if (truckloadG > 0) {
    const loads = stock.onHandG / truckloadG;
    dot = loads < 1 ? 'green' : loads <= 2 && !scheduled ? 'amber' : loads <= 2 ? 'green' : 'red';
  }
  out.push({ key: 'stock_value', value: stock.valueCents, unit: 'cents', dot });

  // Stock age.
  const age = stock.oldestUnsoldAt ? daysBetween(manilaDate(stock.oldestUnsoldAt), today) : null;
  out.push({ key: 'stock_age', value: age, unit: 'days', dot: age == null ? 'none' : age < 14 ? 'green' : age <= 30 ? 'amber' : 'red' });
  const sinceDelivery = stock.lastDeliveryAt ? daysBetween(manilaDate(stock.lastDeliveryAt), today) : null;
  out.push({ key: 'days_since_delivery', value: sinceDelivery, unit: 'days', dot: 'none' });

  // Outstanding advances.
  const balances = advanceBalances(state, nowIso);
  const total = balances.reduce((s, b) => s + Math.max(0, b.balanceCents), 0);
  const overdue = balances.filter((b) => b.overdue);
  const overdueCents = overdue.reduce((s, b) => s + b.balanceCents, 0);
  out.push({
    key: 'advances_overdue',
    value: overdueCents,
    unit: 'cents',
    dot: total === 0 || overdue.length === 0 ? 'green' : overdueCents * 10 < total && !overdue.some((b) => b.daysLate > 30) ? 'amber' : 'red',
  });

  // Price gap: latest selling price minus what a kilo really cost to buy in the last 30 days
  // (farmer prices differ, and pickups add hauling), or the default price when nothing was bought.
  const sell = sellPrice(state);
  const recent = buyingByMode(state, new Date(Date.parse(nowIso) - 30 * 86400000).toISOString());
  const recentNet = recent.reduce((s, m) => s + m.netG, 0);
  const recentCost = recent.reduce((s, m) => s + m.amountCents + m.haulCents, 0);
  const buyCost = recentNet ? Math.round((recentCost * 1000) / recentNet) : (buyPriceAt(state, nowIso)?.centsPerKg ?? null);
  const gap = buyCost != null && sell ? sell.centsPerKg - buyCost : null;
  const target = setting(state, 'target_gap_cents');
  out.push({
    key: 'price_gap',
    value: gap,
    unit: 'cents_per_kg',
    dot: gap == null ? 'none' : gap <= 0 ? 'red' : target > 0 ? (gap >= target ? 'green' : 'amber') : 'none',
  });

  // Last settled delivery: margin per kilo and weight difference.
  const last = live(state.delivery)
    .filter((d) => d.status === 'settled' && d.settledAt)
    .sort((a, b) => Date.parse(b.settledAt!) - Date.parse(a.settledAt!))[0];
  if (last) {
    const r = deliveryResult(last, stock, deliveryLoaderPay(state));
    out.push({
      key: 'last_margin_per_kg',
      value: r.marginPerKgCents,
      unit: 'cents_per_kg',
      dot: r.marginPerKgCents == null ? 'none' : r.marginPerKgCents < 0 ? 'red' : target > 0 && r.marginPerKgCents < target ? 'amber' : 'green',
    });
    const unexplainedTenths = r.unexplainedG != null && last.loadedG ? Math.round((r.unexplainedG * 1000) / last.loadedG) : null;
    out.push({
      key: 'last_weight_diff',
      value: r.weightDiffTenths,
      unit: 'tenths',
      dot: unexplainedTenths == null ? 'none' : unexplainedTenths <= 0 ? 'green' : unexplainedTenths <= 10 ? 'amber' : 'red',
    });
  }

  // Profit this month vs last.
  const month = manilaMonth(nowIso);
  const now = monthProfit(state, month).profitCents;
  const before = monthProfit(state, previousMonth(month)).profitCents;
  out.push({
    key: 'profit_vs_last_month',
    value: now - before,
    unit: 'cents',
    dot: now < 0 ? 'red' : now >= before ? 'green' : before > 0 && (before - now) * 5 <= before ? 'amber' : 'red',
  });
  return out;
}

export type AlertKind =
  | 'truckload_ready'
  | 'request_pending'
  | 'rate_to_accept'
  | 'advance_overdue'
  | 'cash_count_off'
  | 'check_failed'
  | 'price_not_set'
  | 'delivery_to_settle'
  | 'time_out_missing'
  | 'stock_count_off'
  | 'cash_not_counted'
  | 'large_expense';

export interface Alert {
  kind: AlertKind;
  refId?: string;
  amount?: number;
  /** Plain values for the sentence (names, kilos), filled by the app's wording. */
  data?: Record<string, string | number>;
}

export function alerts(state: State, nowIso: string, me?: { id: string; role: 'owner' | 'manager' | 'site' }): Alert[] {
  const out: Alert[] = [];
  const stock = stockSummary(state);
  const truckloadKg = setting(state, 'truckload_kg');
  const waiting = live(state.delivery).some((d) => d.status === 'planned');
  if (truckloadKg > 0 && stock.onHandG >= truckloadKg * 1000 && !waiting) {
    out.push({ kind: 'truckload_ready', amount: stock.onHandG });
  }
  if (!buyPriceAt(state, nowIso)) out.push({ kind: 'price_not_set' });
  if (!me || me.role === 'owner') {
    for (const r of state.request) if (r.status === 'pending') out.push({ kind: 'request_pending', refId: r.id });
  }
  for (const r of state.worker_rate) if (r.status === 'offered') out.push({ kind: 'rate_to_accept', refId: r.id });
  for (const d of live(state.delivery)) if (d.status === 'loaded') out.push({ kind: 'delivery_to_settle', refId: d.id });
  for (const b of advanceBalances(state, nowIso)) if (b.overdue) out.push({ kind: 'advance_overdue', refId: b.advance.id, amount: b.balanceCents });
  for (const c of latestCashCounts(state)) {
    // Recomputed, so entries that synced after the count are included.
    const expected = holderBalance(state.money_entry, c.holderId, c.countedAt);
    if (c.countedCents !== expected) out.push({ kind: 'cash_count_off', refId: c.id, amount: c.countedCents - expected, data: { holderId: c.holderId } });
  }
  for (const m of missingTimeOuts(state, nowIso)) out.push({ kind: 'time_out_missing', refId: m.workerId, data: { date: m.date } });
  const count = openStockCount(state);
  if (count && count.countedG !== count.systemG && (!me || me.role === 'owner')) {
    out.push({ kind: 'stock_count_off', refId: count.id, amount: countResult(count).diffG });
  }
  // A manager holding business cash who has not counted it for a while.
  if (!me || me.role !== 'site') {
    const managers = new Set(state.app_user.filter((u) => u.role === 'manager').map((u) => u.id));
    for (const h of handlerCash(state, nowIso)) {
      if (!h.countDue || !managers.has(h.holderId)) continue;
      if (me && me.role === 'manager' && me.id !== h.holderId) continue;
      out.push({ kind: 'cash_not_counted', refId: h.holderId, amount: h.expectedCents, data: { holderId: h.holderId, days: h.daysSinceCount ?? -1 } });
    }
  }
  // Large costs in the last 7 days, for the owners, other than their own.
  if (!me || me.role === 'owner') {
    const from = new Date(Date.parse(nowIso) - 7 * 86400000).toISOString();
    for (const e of largeExpenses(state, from, new Date(Date.parse(nowIso) + 1).toISOString())) {
      if (me && e.createdBy === me.id) continue;
      out.push({ kind: 'large_expense', refId: e.id, amount: e.amountCents, data: { category: e.category, by: e.createdBy } });
    }
  }
  for (const c of runChecks(state, nowIso)) if (!c.ok && c.level === 'error') out.push({ kind: 'check_failed', refId: c.id });
  return out;
}

export function latestCashCounts(state: Pick<State, 'cash_count'>) {
  const latest = new Map<string, State['cash_count'][number]>();
  for (const c of state.cash_count) {
    const prev = latest.get(c.holderId);
    if (!prev || Date.parse(c.countedAt) > Date.parse(prev.countedAt)) latest.set(c.holderId, c);
  }
  return [...latest.values()];
}

export interface Check {
  id:
    | 'stock_adds_up'
    | 'stock_not_negative'
    | 'cash_adds_up'
    | 'purchases_paid'
    | 'sales_recorded'
    | 'advances_given'
    | 'advances_not_overpaid'
    | 'workers_not_overpaid'
    | 'payslips_paid'
    | 'cash_counts_match'
    | 'purchase_prices'
    | 'late_records';
  ok: boolean;
  level: 'error' | 'warn';
  /** Ids of the records that broke the check. */
  refs: string[];
}

const LATE_SYNC_MS = 2 * 86400000;

/**
 * The daily checks on the dashboard: totals must agree with the entries that
 * make them up. 'error' means the numbers do not add up; 'warn' means
 * something to look at (a cash count off, an old price used, a late sync).
 */
export function runChecks(state: State, nowIso: string): Check[] {
  const checks: Check[] = [];
  const stock = stockSummary(state);
  const purchases = live(state.purchase);
  const loads = live(state.delivery).filter((d) => d.status !== 'planned');

  // Kilos bought − kilos delivered = kilos on hand.
  const bought = purchases.reduce((s, p) => s + p.grossG, 0);
  const delivered = loads.reduce((s, d) => s + (d.loadedG ?? 0), 0);
  checks.push({ id: 'stock_adds_up', ok: bought - delivered + stock.driedG + stock.countedG === stock.onHandG && bought === stock.boughtG, level: 'error', refs: [] });
  checks.push({ id: 'stock_not_negative', ok: !stock.wentNegative && stock.onHandG >= 0, level: 'error', refs: [] });

  // Money in − money out = cash, and each holder's cash sums to it.
  const flows = outsideFlows(state.money_entry);
  let holders = 0;
  for (const v of holderBalances(state.money_entry).values()) holders += v;
  checks.push({ id: 'cash_adds_up', ok: flows.inCents - flows.outCents === holders, level: 'error', refs: [] });

  // Every purchase: amount = cash paid + advance taken off, and both are recorded.
  const entries = live(state.money_entry);
  const repayments = live(state.advance_repayment);
  const bad: string[] = [];
  for (const p of purchases) {
    const cash = entries.filter((e) => e.linkType === 'purchase' && e.linkId === p.id && e.category === 'farmer_payment').reduce((s, e) => s + e.amountCents, 0);
    const adv = repayments.filter((r) => r.purchaseId === p.id).reduce((s, r) => s + r.amountCents, 0);
    if (p.amountCents !== p.cashPaidCents + p.advanceDeductedCents || cash !== p.cashPaidCents || adv !== p.advanceDeductedCents) bad.push(p.id);
  }
  checks.push({ id: 'purchases_paid', ok: bad.length === 0, level: 'error', refs: bad });

  // Every settled delivery has its sale money recorded.
  const unsold = live(state.delivery)
    .filter((d) => d.status === 'settled')
    .filter((d) => {
      const got = entries.filter((e) => e.linkType === 'delivery' && e.linkId === d.id && e.category === 'sale_payment').reduce((s, e) => s + e.amountCents, 0);
      return got !== (d.receivedCents ?? 0);
    })
    .map((d) => d.id);
  checks.push({ id: 'sales_recorded', ok: unsold.length === 0, level: 'error', refs: unsold });

  // Every signed advance has its cash out recorded, and none is repaid past its amount.
  const advances = live(state.advance).filter((a) => a.status === 'active');
  const notGiven = advances
    .filter(
      (a) =>
        entries
          .filter((e) => e.linkType === 'advance' && e.linkId === a.id && (e.category === 'farmer_advance' || e.category === 'worker_advance'))
          .reduce((s, e) => s + e.amountCents, 0) !== a.amountCents,
    )
    .map((a) => a.id);
  checks.push({ id: 'advances_given', ok: notGiven.length === 0, level: 'error', refs: notGiven });
  const over = advanceBalances(state, nowIso).filter((b) => b.balanceCents < 0).map((b) => b.advance.id);
  checks.push({ id: 'advances_not_overpaid', ok: over.length === 0, level: 'error', refs: over });

  // Workers are not paid more than they earned (hauling, or days on the site tablet).
  const overpaid = workerPay(state, nowIso).filter((w) => w.dueCents < 0).map((w) => w.worker.id);
  checks.push({ id: 'workers_not_overpaid', ok: overpaid.length === 0, level: 'warn', refs: overpaid });

  // Every payslip: gross = cash + advance taken off, and both are recorded.
  const badSlips = live(state.payslip)
    .filter((p) => {
      const cash = entries.filter((e) => e.linkType === 'payslip' && e.linkId === p.id && e.category === 'worker_pay').reduce((s, e) => s + e.amountCents, 0);
      const adv = repayments.filter((r) => r.moneyEntryId === p.id).reduce((s, r) => s + r.amountCents, 0);
      return p.grossCents !== p.netCents + p.advanceCents || cash !== p.netCents || adv !== p.advanceCents;
    })
    .map((p) => p.id);
  checks.push({ id: 'payslips_paid', ok: badSlips.length === 0, level: 'error', refs: badSlips });

  // Latest cash count per holder matches what the entries say they should hold.
  const off = latestCashCounts(state)
    .filter((c) => c.countedCents !== holderBalance(state.money_entry, c.holderId, c.countedAt))
    .map((c) => c.id);
  checks.push({ id: 'cash_counts_match', ok: off.length === 0, level: 'warn', refs: off });

  // Purchases paid at a price other than the one on record for that farmer and way of buying.
  const offPrice = purchases
    .filter((p) => {
      const price = priceFor(state, p.farmerId, p.mode, p.createdAt);
      return price != null && price.centsPerKg !== p.priceCentsPerKg;
    })
    .map((p) => p.id);
  checks.push({ id: 'purchase_prices', ok: offPrice.length === 0, level: 'warn', refs: offPrice });

  // Records that reached the server more than two days after they were made.
  const late = [...purchases, ...loads, ...entries]
    .filter((r) => r.syncedAt && Date.parse(r.syncedAt) - Date.parse(r.createdAt) > LATE_SYNC_MS)
    .map((r) => r.id);
  checks.push({ id: 'late_records', ok: late.length === 0, level: 'warn', refs: late });

  return checks;
}
