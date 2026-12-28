import { describe, expect, it } from 'vitest';
import { advanceBalances, allDeliveryShares, cashOnHand, deliveryReport, holderBalance, paySheet, runChecks, stockSummary, type CommandType } from '../src/index';
import { Books, MANAGER, OWNER, SIG, SITE } from './helpers';

const t = (day: number, hour = 1) => `2026-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00.000Z`;
const SALT = 'c2FsdHNhbHRzYWx0c2FsdA';
const HASH = 'aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g';

function setup() {
  const b = new Books();
  b.run(OWNER, 'cash_in', { category: 'capital_in', amountCents: 500_000_00 }, t(1));
  b.run(OWNER, 'set_buy_price', { centsPerKg: 45_00 }, t(1));
  b.run(OWNER, 'set_setting', { key: 'default_daily_cents', value: 500_00 }, t(1));
  b.run(MANAGER, 'set_pin', { kind: 'staff', salt: SALT, hash: HASH }, t(1));
  const pedro = b.run(OWNER, 'add_farmer', { name: 'Pedro Santos' }, t(1));
  const mill = b.run(OWNER, 'add_buyer', { name: 'Mill A' }, t(1));
  return { b, pedro, mill };
}

/** Every row of every table, to compare the books before an entry and after it is erased. */
const rowsOf = (b: Books) => Object.fromEntries(Object.entries(b.state).map(([k, v]) => [k, (v as unknown[]).length]));

describe('owners erase entries, leaving no trace', () => {
  it('erases a purchase with its payment and its advance take-off, as if it was never made', () => {
    const { b, pedro } = setup();
    const adv = b.run(OWNER, 'advance_create', { partyType: 'farmer', partyId: pedro, amountCents: 1_000_00, dueDate: '2027-01-31', repayment: 'sales' }, t(2));
    b.run(OWNER, 'advance_sign', { advanceId: adv, termsText: 'Borrows ₱1,000.00', borrowerSignature: SIG, ownerSignature: SIG }, t(2));
    const before = { rows: rowsOf(b), cash: cashOnHand(b.state), mgr: holderBalance(b.state.money_entry, MANAGER.userId) };
    const pid = b.run(MANAGER, 'purchase', { ticketNo: 'M1-000080', farmerId: pedro, grossKg: 100, moisturePct: 6, priceCentsPerKg: 45_00 }, t(3));
    expect(advanceBalances(b.state, t(3))[0]!.balanceCents).toBeLessThan(1_000_00);
    b.run(OWNER, 'erase', { target: 'purchase', targetId: pid, reason: 'Wrong entry' }, t(4));
    // The purchase, its cash line and its repayment are gone; only the deletion log has a line.
    expect(rowsOf(b)).toEqual({ ...before.rows, deletion_log: 1 });
    expect(b.state.purchase.some((p) => p.id === pid)).toBe(false);
    expect(cashOnHand(b.state)).toBe(before.cash);
    expect(holderBalance(b.state.money_entry, MANAGER.userId)).toBe(before.mgr);
    expect(stockSummary(b.state).onHandG).toBe(0);
    expect(advanceBalances(b.state, t(4))[0]!.balanceCents).toBe(1_000_00);
    expect(runChecks(b.state, t(28)).filter((c) => !c.ok)).toEqual([]);
  });

  it('erases trucking paid at loading on its own, and the truck’s profit follows', () => {
    const { b, pedro, mill } = setup();
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000001', farmerId: pedro, grossKg: 1000, moisturePct: 6, priceCentsPerKg: 45_00 }, t(2));
    const d = b.run(OWNER, 'delivery_load', { ticketNo: 'A1-000101', buyerId: mill, loadedKg: 1000, haulingCents: 2_000_00 }, t(3));
    b.run(OWNER, 'delivery_settle', { deliveryId: d, buyerGrossKg: 1000, buyerMoisturePct: 6, priceCentsPerKg: 60_00, receivedCents: 60_000_00 }, t(4));
    expect(deliveryReport(b.state, d)!.marginCents).toBe(13_000_00);
    const cash = cashOnHand(b.state);
    const trucking = b.state.money_entry.find((e) => e.linkType === 'delivery' && e.category === 'hauling')!;
    b.run(OWNER, 'erase', { target: 'money_entry', targetId: trucking.id, reason: 'Wrong entry' }, t(5));
    expect(b.state.money_entry.some((e) => e.id === trucking.id)).toBe(false);
    expect(cashOnHand(b.state)).toBe(cash + 2_000_00);
    expect(deliveryReport(b.state, d)!.marginCents).toBe(15_000_00);
    // The sale's own money line still goes only with the truck.
    const sale = b.state.money_entry.find((e) => e.linkType === 'delivery' && e.category === 'sale_payment')!;
    expect(b.tryRun(OWNER, 'erase', { target: 'money_entry', targetId: sale.id, reason: 'Wrong entry' }, t(5))).toMatchObject({ ok: false, error: 'wrong_state' });
    // The whole truck, with its shares choice, can go; the copra is back in the bodega.
    const h = b.run(OWNER, 'add_shareholder', { name: 'Tito' }, t(1));
    b.run(OWNER, 'set_shares', { lines: [{ shareholderId: h, kind: 'fixed', fixedCents: 100_00 }] }, t(1));
    b.run(OWNER, 'share_choice', { deliveryId: d, payFixed: false }, t(6));
    // The purchase can't go while its copra is on the truck: the books would show more sold than bought.
    const buy = b.state.purchase[0]!.id;
    expect(b.tryRun(OWNER, 'erase', { target: 'purchase', targetId: buy, reason: 'Wrong entry' }, t(6))).toMatchObject({ ok: false, error: 'copra_on_truck' });
    b.run(OWNER, 'erase', { target: 'delivery', targetId: d, reason: 'Wrong entry' }, t(6));
    expect(b.state.delivery).toHaveLength(0);
    expect(b.state.share_choice).toHaveLength(0);
    expect(b.state.money_entry.some((e) => e.linkType === 'delivery')).toBe(false);
    expect(allDeliveryShares(b.state).size).toBe(0);
    expect(stockSummary(b.state).onHandG).toBe(1_000_000);
    expect(runChecks(b.state, t(28)).filter((c) => !c.ok)).toEqual([]);
    // With the truck gone, the purchase can go too.
    b.run(OWNER, 'erase', { target: 'purchase', targetId: buy, reason: 'Wrong entry' }, t(7));
    expect(stockSummary(b.state).onHandG).toBe(0);
  });

  it('erases a week’s pay, so it is owed again, and extra pay for a day not yet paid', () => {
    const { b } = setup();
    const ben = b.run(SITE, 'add_worker', { staffId: MANAGER.userId, name: 'Ben', kind: 'loader' }, t(1));
    const pending = b.state.request.find((r) => r.type === 'worker_rate' && r.status === 'pending');
    if (pending) b.run(OWNER, 'decide_request', { requestId: pending.id, approve: true }, t(1));
    const rate = b.state.worker_rate.find((r) => r.workerId === ben && r.status === 'offered')!;
    b.run(SITE, 'accept_rate', { rateId: rate.id, signature: SIG }, t(1));
    b.run(SITE, 'time_log', { workerId: ben, type: 'in' }, t(2, 0));
    b.run(SITE, 'time_log', { workerId: ben, type: 'out' }, t(2, 8));
    const extra = b.run(OWNER, 'pay_adjust', { workerId: ben, date: '2026-12-02', amountCents: 100_00, reason: 'Heavy truck' }, t(2, 9));
    b.run(OWNER, 'erase', { target: 'pay_adjustment', targetId: extra, reason: 'Wrong entry' }, t(2, 9));
    expect(b.state.pay_adjustment).toHaveLength(0);
    const cash = cashOnHand(b.state);
    const slip = b.run(OWNER, 'pay_week', { workerId: ben, weekStart: '2026-11-30' }, t(2, 10));
    expect(cashOnHand(b.state)).toBe(cash - 500_00);
    expect(paySheet(b.state, '2026-11-30', t(2, 11)).find((r) => r.worker.id === ben)!.dueCents).toBe(0);
    b.run(OWNER, 'erase', { target: 'payslip', targetId: slip, reason: 'Wrong entry' }, t(2, 12));
    expect(b.state.payslip).toHaveLength(0);
    expect(b.state.money_entry.some((e) => e.linkType === 'payslip')).toBe(false);
    expect(cashOnHand(b.state)).toBe(cash);
    expect(paySheet(b.state, '2026-11-30', t(2, 13)).find((r) => r.worker.id === ben)!.dueCents).toBe(500_00);
  });

  it('needs a reason, and keeps who, when, what and why in the deletion log', () => {
    const { b, pedro } = setup();
    const pid = b.run(OWNER, 'purchase', { ticketNo: 'A1-000007', farmerId: pedro, grossKg: 100, moisturePct: 6, priceCentsPerKg: 45_00 }, t(2));
    expect(b.tryRun(OWNER, 'erase', { target: 'purchase', targetId: pid }, t(3))).toMatchObject({ ok: false, error: 'bad_input' });
    expect(b.tryRun(OWNER, 'erase', { target: 'purchase', targetId: pid, reason: '   ' }, t(3))).toMatchObject({ ok: false, error: 'bad_input' });
    b.run(OWNER, 'erase', { target: 'purchase', targetId: pid, reason: 'Typed twice' }, t(3));
    expect(b.state.deletion_log).toEqual([
      expect.objectContaining({ tableName: 'purchase', kind: 'purchase', summary: 'A1-000007 · Pedro Santos · 100 kg · ₱4,500.00', amountCents: 4_500_00, reason: 'Typed twice', deletedBy: OWNER.userId, deletedAt: t(3) }),
    ]);
  });

  it('refuses the manager, the tablet and a loader’s tablet for every kind of entry', () => {
    const { b, pedro } = setup();
    const pid = b.run(MANAGER, 'purchase', { ticketNo: 'M1-000001', farmerId: pedro, grossKg: 10, moisturePct: 6, priceCentsPerKg: 45_00 }, t(2));
    const cashOut = b.run(MANAGER, 'cash_out', { category: 'supplies', amountCents: 100_00 }, t(2));
    const kinds: [string, string][] = [
      ['purchase', pid],
      ['money_entry', cashOut],
      ['delivery', 'x-delivery'],
      ['advance', 'x-advance'],
      ['payslip', 'x-payslip'],
      ['pay_adjustment', 'x-adjust'],
    ];
    for (const [target, targetId] of kinds) {
      expect(b.tryRun(MANAGER, 'erase' as CommandType, { target, targetId, reason: 'x' }, t(3))).toMatchObject({ ok: false, error: 'not_allowed' });
      expect(b.tryRun(SITE, 'erase' as CommandType, { target, targetId, reason: 'x' }, t(3))).toMatchObject({ ok: false, error: 'not_allowed' });
    }
    // Nor can the manager mark them a mistake any more, even their own from today.
    expect(b.tryRun(MANAGER, 'void', { target: 'purchase', targetId: pid, reason: 'typo' }, t(2, 2))).toMatchObject({ ok: false, error: 'not_allowed' });
    expect(b.tryRun(MANAGER, 'void', { target: 'money_entry', targetId: cashOut, reason: 'typo' }, t(2, 2))).toMatchObject({ ok: false, error: 'not_allowed' });
    expect(b.state.purchase).toHaveLength(1);
  });
});
