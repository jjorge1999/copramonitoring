import { describe, expect, it } from 'vitest';
import { alerts, cashOnHand, handlerCash, interestReceivedBefore, pcaSummary, runChecks, weeklySummary } from '../src/index';
import { Books, MANAGER, OWNER, SIG } from './helpers';

const t = (day: number, hour = 1) => `2026-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00.000Z`;

/** Monday Dec 7 to Sunday Dec 13, 2026: a manager buys, spends, loads and sells. */
function week() {
  const b = new Books();
  b.run(OWNER, 'cash_in', { category: 'capital_in', amountCents: 500_000_00 }, t(1));
  b.run(OWNER, 'set_buy_price', { centsPerKg: 45_00 }, t(1));
  const pedro = b.run(OWNER, 'add_farmer', { name: 'Pedro Santos' }, t(1));
  const mill = b.run(OWNER, 'add_buyer', { name: 'Mill A' }, t(1));
  b.run(OWNER, 'cash_out', { category: 'give_cash', amountCents: 50_000_00, toHolder: MANAGER.userId }, t(2));
  // 1,000 kg at 12% is 920 kg net at ₱45: ₱41,400.
  b.run(MANAGER, 'purchase', { ticketNo: 'M1-000001', farmerId: pedro, grossKg: 1000, moisturePct: 12, priceCentsPerKg: 45_00 }, t(8));
  b.run(MANAGER, 'cash_out', { category: 'supplies', amountCents: 500_00, note: 'sacks' }, t(8, 3));
  const big = b.run(MANAGER, 'cash_out', { category: 'other_expense', amountCents: 6_000_00, note: 'scale repair' }, t(9));
  const d = b.run(MANAGER, 'delivery_load', { ticketNo: 'M1-000002', buyerId: mill, loadedKg: 1000 }, t(10));
  b.run(MANAGER, 'delivery_settle', { deliveryId: d, buyerGrossKg: 990, buyerMoisturePct: 11, priceCentsPerKg: 52_00, receivedCents: 50_000_00 }, t(11));
  return { b, pedro, mill, big, d };
}

describe('weekly summary', () => {
  it('adds up the week from the entries, with cash and stock at both ends', () => {
    const { b, big } = week();
    const s = weeklySummary(b.state, '2026-12-07', t(14, 4));
    expect(s).toMatchObject({
      weekStart: '2026-12-07',
      weekEnd: '2026-12-13',
      purchases: 1,
      boughtG: 1_000_000,
      boughtNetG: 920_000,
      paidFarmersCents: 41_400_00,
      buyCostPerKgCents: 41_40,
      deliveriesLoaded: 1,
      loadedG: 1_000_000,
      deliveriesSettled: 1,
      receivedCents: 50_000_00,
      marginCents: 8_600_00,
      buyerShortG: 10_000,
      stockStartG: 0,
      stockEndG: 0,
      cashStartCents: 500_000_00,
      cashEndCents: 502_100_00,
      advancesGivenCents: 0,
    });
    expect(s.expensesByCategory).toEqual([
      { category: 'other_expense', cents: 6_000_00 },
      { category: 'supplies', cents: 500_00 },
    ]);
    expect(s.largeExpenses.map((e) => e.id)).toEqual([big]);
    expect(s.cashEndCents).toBe(cashOnHand(b.state));
    expect(s.checksFailing).toEqual(runChecks(b.state, t(14, 4)).filter((c) => !c.ok).map((c) => c.id));

    // The week before had nothing but the owners' capital.
    const prev = weeklySummary(b.state, '2026-11-30', t(14, 4));
    expect(prev).toMatchObject({ purchases: 0, boughtG: 0, buyCostPerKgCents: null, cashStartCents: 0, cashEndCents: 500_000_00 });
  });

  it('stops at now for a week that is not over', () => {
    const { b } = week();
    // Wednesday Dec 9, 09:00 Manila: the purchase is in, the sale is not.
    const s = weeklySummary(b.state, '2026-12-07', t(9, 1));
    expect(s).toMatchObject({ purchases: 1, deliveriesLoaded: 0, stockEndG: 1_000_000 });
  });

  it('counts interest received in the week', () => {
    const b = new Books();
    b.run(OWNER, 'cash_in', { category: 'capital_in', amountCents: 100_000_00 }, t(1));
    const pedro = b.run(OWNER, 'add_farmer', { name: 'Pedro Santos' }, t(1));
    // ₱10,000 at 1% a month for 30 days: ₱100 interest, ₱10,100 to repay.
    const adv = b.run(OWNER, 'advance_create', { partyType: 'farmer', partyId: pedro, amountCents: 10_000_00, dueDate: '2026-12-31', repayment: 'cash' }, t(1));
    b.run(OWNER, 'advance_sign', { advanceId: adv, termsText: 'Total due ₱10,100.00', borrowerSignature: SIG, ownerSignature: SIG, interestType: 'month', interestRateBp: 100 }, t(1));
    b.run(OWNER, 'advance_repay_cash', { advanceId: adv, amountCents: 60_00 }, t(8));
    b.run(OWNER, 'advance_repay_cash', { advanceId: adv, amountCents: 1_000_00 }, t(15));
    expect(interestReceivedBefore(b.state, t(31))).toBe(100_00);
    expect(weeklySummary(b.state, '2026-12-07', t(20)).interestReceivedCents).toBe(60_00);
    expect(weeklySummary(b.state, '2026-12-14', t(20)).interestReceivedCents).toBe(40_00);
    expect(weeklySummary(b.state, '2026-11-30', t(20)).advancesGivenCents).toBe(10_000_00);
  });
});

describe('cash with each handler', () => {
  it('tells owners and the manager when the manager has not counted', () => {
    const { b } = week();
    const now = t(12);
    const h = handlerCash(b.state, now).find((x) => x.holderId === MANAGER.userId)!;
    // ₱50,000 − ₱41,400 − ₱500 − ₱6,000 + ₱50,000 received.
    expect(h).toMatchObject({ expectedCents: 52_100_00, lastCountAt: null, daysSinceCount: null, countDue: true });
    expect(alerts(b.state, now, { id: OWNER.userId, role: 'owner' }).filter((a) => a.kind === 'cash_not_counted')).toHaveLength(1);
    expect(alerts(b.state, now, { id: MANAGER.userId, role: 'manager' }).filter((a) => a.kind === 'cash_not_counted')).toHaveLength(1);

    b.run(MANAGER, 'cash_count', { countedCents: 52_000_00 }, t(12, 10));
    const after = handlerCash(b.state, t(13)).find((x) => x.holderId === MANAGER.userId)!;
    expect(after).toMatchObject({ daysSinceCount: 1, lastCountDiffCents: -100_00, countDue: false });
    expect(alerts(b.state, t(13), { id: OWNER.userId, role: 'owner' }).some((a) => a.kind === 'cash_not_counted')).toBe(false);
    // Counted on the 12th (Manila): due again after 2 days.
    expect(handlerCash(b.state, t(15)).find((x) => x.holderId === MANAGER.userId)!.countDue).toBe(true);

    // Owners can turn it off.
    b.run(OWNER, 'set_setting', { key: 'cash_count_days', value: 0 }, t(15));
    expect(alerts(b.state, t(15), { id: OWNER.userId, role: 'owner' }).some((a) => a.kind === 'cash_not_counted')).toBe(false);
  });
});

describe('large expenses', () => {
  it('tells owners about costs at or above their amount, for 7 days', () => {
    const { b, big } = week();
    const owner = (at: string) => alerts(b.state, at, { id: OWNER.userId, role: 'owner' }).filter((a) => a.kind === 'large_expense');
    expect(owner(t(10))).toMatchObject([{ refId: big, amount: 6_000_00, data: { category: 'other_expense', by: MANAGER.userId } }]);
    expect(alerts(b.state, t(10), { id: MANAGER.userId, role: 'manager' }).some((a) => a.kind === 'large_expense')).toBe(false);
    expect(owner(t(17))).toEqual([]);

    b.run(OWNER, 'set_setting', { key: 'large_expense_cents', value: 400_00 }, t(10));
    expect(owner(t(10)).map((a) => a.amount)).toEqual([6_000_00, 500_00]);
    b.run(OWNER, 'set_setting', { key: 'large_expense_cents', value: 0 }, t(10));
    expect(owner(t(10))).toEqual([]);
    expect(b.tryRun(MANAGER, 'set_setting', { key: 'large_expense_cents', value: 1 }, t(10))).toMatchObject({ ok: false, error: 'not_allowed' });
  });
});

describe('PCA monthly summary', () => {
  it('totals purchases and deliveries for the month', () => {
    const { b, pedro, mill } = week();
    const s = pcaSummary(b.state, '2026-12', t(20));
    expect(s).toMatchObject({
      month: '2026-12',
      purchases: 1,
      farmers: 1,
      boughtG: 1_000_000,
      boughtNetG: 920_000,
      avgMoistureTenths: 120,
      amountCents: 41_400_00,
      avgPriceCentsPerKg: 45_00,
      deliveries: 1,
      deliveredG: 1_000_000,
      stockStartG: 0,
      stockEndG: 0,
    });
    expect(s.byBuyer).toEqual([{ buyerId: mill, deliveries: 1, loadedG: 1_000_000, buyerNetG: expect.any(Number) }]);
    expect(pedro).toBeTruthy();
    expect(pcaSummary(b.state, '2026-11', t(20))).toMatchObject({ purchases: 0, avgMoistureTenths: null, avgPriceCentsPerKg: null });
  });
});
