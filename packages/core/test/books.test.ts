import { describe, expect, it } from 'vitest';
import {
  advanceBalances,
  applyChanges,
  applyCommand,
  bigNumbers,
  cashOnHand,
  deliveryResult,
  holderBalance,
  monthProfit,
  runChecks,
  stockSummary,
  workerPay,
  alerts,
  buyingByMode,
  farmerPriceHistory,
  farmerPrices,
  priceFor,
  usualMode,
} from '../src/index';
import { Books, MANAGER, OWNER, SIG, SITE } from './helpers';

const DAY1 = '2026-12-01T01:00:00.000Z'; // 9:00 AM Manila
const t = (day: number, hour = 1) => `2026-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00.000Z`;

function failing(books: Books) {
  return runChecks(books.state, t(28)).filter((c) => !c.ok);
}

function setup() {
  const b = new Books();
  b.run(OWNER, 'cash_in', { category: 'capital_in', amountCents: 200_000_00 }, DAY1);
  b.run(OWNER, 'set_buy_price', { centsPerKg: 45_00 }, DAY1);
  const pedro = b.run(OWNER, 'add_farmer', { name: 'Pedro Santos', barangay: 'Poblacion' }, DAY1);
  const mill = b.run(OWNER, 'add_buyer', { name: 'Mill A', truckloadKg: 5000 }, DAY1);
  return { b, pedro, mill };
}

describe('buying', () => {
  it('works out the deduction, amount and cash from three typed values', () => {
    const { b, pedro } = setup();
    const id = b.run(OWNER, 'purchase', { ticketNo: 'A1-000001', farmerId: pedro, grossKg: 412, moisturePct: 12, priceCentsPerKg: 45_00 }, t(2));
    const p = b.state.purchase.find((x) => x.id === id)!;
    expect(p).toMatchObject({ grossG: 412_000, deductionBp: 800, deductionG: 32_960, netG: 379_040, amountCents: 1_705_680, cashPaidCents: 1_705_680, advanceDeductedCents: 0 });
    expect(cashOnHand(b.state)).toBe(200_000_00 - 1_705_680);
    expect(stockSummary(b.state).onHandG).toBe(412_000);
    expect(failing(b)).toEqual([]);
  });

  it('rejects copra at 14% moisture and above', () => {
    const { b, pedro } = setup();
    const r = b.tryRun(OWNER, 'purchase', { ticketNo: 'A1-000002', farmerId: pedro, grossKg: 100, moisturePct: 14, priceCentsPerKg: 45_00 }, t(2));
    expect(r).toEqual({ ok: false, error: 'moisture_reject' });
  });

  it('refuses a ticket number used twice', () => {
    const { b, pedro } = setup();
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000003', farmerId: pedro, grossKg: 10, moisturePct: 6, priceCentsPerKg: 45_00 }, t(2));
    const r = b.tryRun(OWNER, 'purchase', { ticketNo: 'A1-000003', farmerId: pedro, grossKg: 10, moisturePct: 6, priceCentsPerKg: 45_00 }, t(2));
    expect(r).toMatchObject({ ok: false, error: 'duplicate_ticket' });
  });

  it('is harmless when the same command arrives twice', () => {
    const { b, pedro } = setup();
    const cmd = { id: 'same-command-0001', type: 'purchase' as const, at: t(2), payload: { ticketNo: 'A1-000004', farmerId: pedro, grossKg: 10, moisturePct: 6, priceCentsPerKg: 45_00 } };
    const r1 = applyCommand(b.state, cmd, OWNER, t(2));
    if (!r1.ok) throw new Error('first failed');
    const s1 = applyChanges(b.state, r1.changes);
    const s2 = applyChanges(s1, r1.changes);
    expect(s2.purchase).toHaveLength(1);
    expect(s2.money_entry).toHaveLength(s1.money_entry.length);
  });
});

describe('advances', () => {
  it('goes manager request → owner approval → both signatures → taken off the next sale', () => {
    const { b, pedro } = setup();
    const adv = b.run(MANAGER, 'advance_create', { partyType: 'farmer', partyId: pedro, amountCents: 3_000_00, dueDate: '2027-01-31', repayment: 'sales', purpose: 'fertilizer' }, t(3));
    expect(b.state.advance[0]!.status).toBe('requested');
    // The manager cannot sign it, and nothing is paid out yet.
    expect(b.tryRun(MANAGER, 'advance_sign', { advanceId: adv, termsText: 'x', borrowerSignature: SIG, ownerSignature: SIG }, t(3))).toMatchObject({ ok: false });
    expect(cashOnHand(b.state)).toBe(200_000_00);

    const req = b.state.request.find((r) => r.refId === adv)!;
    b.run(OWNER, 'decide_request', { requestId: req.id, approve: true }, t(3, 2));
    b.run(OWNER, 'advance_sign', { advanceId: adv, termsText: 'Pedro Santos borrows ₱3,000.00 ...', borrowerSignature: SIG, ownerSignature: SIG }, t(3, 3));
    expect(cashOnHand(b.state)).toBe(197_000_00);
    expect(bigNumbers(b.state, t(3, 4)).advancesOwedCents).toBe(3_000_00);

    // Next sale: ₱17,056.80, of which ₱3,000 goes to the advance.
    const pid = b.run(OWNER, 'purchase', { ticketNo: 'A1-000010', farmerId: pedro, grossKg: 412, moisturePct: 12, priceCentsPerKg: 45_00 }, t(4));
    const p = b.state.purchase.find((x) => x.id === pid)!;
    expect(p.advanceDeductedCents).toBe(3_000_00);
    expect(p.cashPaidCents).toBe(1_705_680 - 3_000_00);
    expect(advanceBalances(b.state, t(4))[0]!.balanceCents).toBe(0);
    expect(failing(b)).toEqual([]);
  });

  it('lets the owner take off less than the full advance', () => {
    const { b, pedro } = setup();
    const adv = b.run(OWNER, 'advance_create', { partyType: 'farmer', partyId: pedro, amountCents: 5_000_00, dueDate: '2027-01-31', repayment: 'sales' }, t(3));
    b.run(OWNER, 'advance_sign', { advanceId: adv, termsText: 'Borrows ₱5,000.00', borrowerSignature: SIG, ownerSignature: SIG }, t(3));
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000011', farmerId: pedro, grossKg: 100, moisturePct: 6, priceCentsPerKg: 45_00, advanceDeductCents: 1_000_00 }, t(4));
    expect(advanceBalances(b.state, t(4))[0]!.balanceCents).toBe(4_000_00);
    b.run(OWNER, 'advance_repay_cash', { advanceId: adv, amountCents: 4_000_00 }, t(5));
    expect(advanceBalances(b.state, t(5))[0]!.balanceCents).toBe(0);
    expect(b.tryRun(OWNER, 'advance_repay_cash', { advanceId: adv, amountCents: 1 }, t(5))).toMatchObject({ ok: false, error: 'too_much' });
    expect(failing(b)).toEqual([]);
  });

  it('lets the owner delete a cash payback on its own, which puts the amount back on the advance and takes the cash back off', () => {
    const { b, pedro } = setup();
    const adv = b.run(OWNER, 'advance_create', { partyType: 'farmer', partyId: pedro, amountCents: 1_000_00, dueDate: '2027-01-31', repayment: 'cash' }, t(3));
    b.run(OWNER, 'advance_sign', { advanceId: adv, termsText: 'Borrows ₱1,000.00', borrowerSignature: SIG, ownerSignature: SIG }, t(3));
    const held = holderBalance(b.state.money_entry, OWNER.userId);
    const pay = b.run(OWNER, 'advance_repay_cash', { advanceId: adv, amountCents: 400_00 }, t(4));
    expect(holderBalance(b.state.money_entry, OWNER.userId)).toBe(held + 400_00);
    b.run(OWNER, 'void', { target: 'money_entry', targetId: pay, reason: 'Deleted by the owner' }, t(5));
    expect(advanceBalances(b.state, t(5))[0]!.balanceCents).toBe(1_000_00);
    expect(holderBalance(b.state.money_entry, OWNER.userId)).toBe(held);
    // The money that went out for the advance itself still goes only with the advance.
    const out = b.state.money_entry.find((e) => e.linkType === 'advance' && e.category !== 'advance_repaid')!;
    expect(b.tryRun(OWNER, 'void', { target: 'money_entry', targetId: out.id, reason: 'x' }, t(5))).toMatchObject({ ok: false, error: 'wrong_state' });
    expect(failing(b)).toEqual([]);
  });

  it('flags an advance past its due date', () => {
    const { b, pedro } = setup();
    const adv = b.run(OWNER, 'advance_create', { partyType: 'farmer', partyId: pedro, amountCents: 1_000_00, dueDate: '2026-12-10', repayment: 'cash' }, t(3));
    b.run(OWNER, 'advance_sign', { advanceId: adv, termsText: 'Borrows ₱1,000.00', borrowerSignature: SIG, ownerSignature: SIG }, t(3));
    expect(alerts(b.state, t(20)).some((a) => a.kind === 'advance_overdue')).toBe(true);
  });
});

describe('deliveries and profit', () => {
  it('takes kilos out at average cost and works out the margin from the buyer slip', () => {
    const { b, pedro, mill } = setup();
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000020', farmerId: pedro, grossKg: 1000, moisturePct: 12, priceCentsPerKg: 45_00 }, t(2)); // net 920 kg → ₱41,400
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000021', farmerId: pedro, grossKg: 1000, moisturePct: 6, priceCentsPerKg: 45_00 }, t(3)); // net 1000 kg → ₱45,000
    const did = b.run(MANAGER, 'delivery_load', { ticketNo: 'M1-000001', buyerId: mill, loadedKg: 2000, sacks: 40, haulingCents: 3_000_00 }, t(5));
    expect(stockSummary(b.state).onHandG).toBe(0);
    b.run(MANAGER, 'delivery_settle', { deliveryId: did, buyerGrossKg: 1950, buyerMoisturePct: 7, priceCentsPerKg: 52_00, receivedCents: 100_000_00 }, t(6));
    const d = b.state.delivery.find((x) => x.id === did)!;
    // Buyer: 1950 kg at 7% → 1% off → 1930.5 kg × ₱52 = ₱100,386
    expect(d).toMatchObject({ buyerNetG: 1_930_500, expectedCents: 100_386_00, status: 'settled' });
    const r = deliveryResult(d, stockSummary(b.state));
    expect(r.costCents).toBe(86_400_00);
    expect(r.marginCents).toBe(100_000_00 - 86_400_00 - 3_000_00);
    expect(r.paymentDiffCents).toBe(-386_00);
    expect(r.weightDiffG).toBe(50_000);
    // Stock averaged 9% moisture; at the buyer's 7% it should weigh about 1957 kg, so about 7 kg is unexplained.
    expect(r.expectedBuyerG).toBe(1_956_989);
    expect(r.unexplainedG).toBe(6_989);

    const profit = monthProfit(b.state, '2026-12');
    expect(profit.profitCents).toBe(100_000_00 - 86_400_00 - 3_000_00);
    // Sale money went to the manager; cash adds up across holders.
    expect(holderBalance(b.state.money_entry, MANAGER.userId)).toBe(100_000_00 - 3_000_00);
    expect(failing(b)).toEqual([]);
  });

  it('raises the truckload alert when stock reaches the truckload size', () => {
    const { b, pedro } = setup();
    b.run(OWNER, 'set_setting', { key: 'truckload_kg', value: 1000 }, DAY1);
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000030', farmerId: pedro, grossKg: 999, moisturePct: 6, priceCentsPerKg: 45_00 }, t(2));
    expect(alerts(b.state, t(2)).some((a) => a.kind === 'truckload_ready')).toBe(false);
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000031', farmerId: pedro, grossKg: 1, moisturePct: 6, priceCentsPerKg: 45_00 }, t(2));
    expect(alerts(b.state, t(2)).some((a) => a.kind === 'truckload_ready')).toBe(true);
  });

  it('flags a truck loaded with more than the records show on hand', () => {
    const { b, pedro, mill } = setup();
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000040', farmerId: pedro, grossKg: 100, moisturePct: 6, priceCentsPerKg: 45_00 }, t(2));
    b.run(OWNER, 'delivery_load', { ticketNo: 'A1-000041', buyerId: mill, loadedKg: 150 }, t(3));
    expect(failing(b).map((c) => c.id)).toContain('stock_not_negative');
    // The missing purchase syncs late (it was made before the load): the check clears.
    b.run(MANAGER, 'purchase', { ticketNo: 'M1-000042', farmerId: pedro, grossKg: 60, moisturePct: 6, priceCentsPerKg: 45_00 }, t(2, 2));
    expect(failing(b).map((c) => c.id)).not.toContain('stock_not_negative');
  });
});

describe('cash', () => {
  it('moves cash between holders without changing the total, and checks the day-end count', () => {
    const { b } = setup();
    b.run(OWNER, 'cash_out', { category: 'give_cash', amountCents: 50_000_00, toHolder: MANAGER.userId }, t(2));
    expect(cashOnHand(b.state)).toBe(200_000_00);
    expect(holderBalance(b.state.money_entry, MANAGER.userId)).toBe(50_000_00);
    b.run(MANAGER, 'cash_out', { category: 'supplies', amountCents: 500_00, note: 'sacks' }, t(2, 3));
    b.run(MANAGER, 'cash_count', { countedCents: 49_400_00 }, t(2, 10));
    const count = b.state.cash_count[0]!;
    expect(count.expectedCents).toBe(49_500_00);
    expect(alerts(b.state, t(2, 11)).find((a) => a.kind === 'cash_count_off')?.amount).toBe(-100_00);
    expect(runChecks(b.state, t(3)).find((c) => c.id === 'cash_counts_match')!.ok).toBe(false);
  });

  it('only lets owners withdraw or add capital', () => {
    const { b } = setup();
    expect(b.tryRun(MANAGER, 'cash_out', { category: 'owner_withdrawal', amountCents: 100 }, t(2))).toMatchObject({ ok: false, error: 'not_allowed' });
    expect(b.tryRun(MANAGER, 'cash_in', { category: 'capital_in', amountCents: 100 }, t(2))).toMatchObject({ ok: false, error: 'not_allowed' });
  });

  it('catches a purchase whose payment is missing from the ledger', () => {
    const { b, pedro } = setup();
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000050', farmerId: pedro, grossKg: 100, moisturePct: 6, priceCentsPerKg: 45_00 }, t(2));
    b.state = { ...b.state, money_entry: b.state.money_entry.filter((e) => e.category !== 'farmer_payment') };
    expect(failing(b).map((c) => c.id)).toContain('purchases_paid');
  });
});

describe('prices', () => {
  it('sends a manager price change to the owners first', () => {
    const { b } = setup();
    b.run(MANAGER, 'set_buy_price', { centsPerKg: 46_00 }, t(2));
    expect(b.state.price_change.filter((c) => c.type === 'buy')).toHaveLength(1);
    const req = b.state.request.find((r) => r.type === 'buy_price')!;
    b.run(OWNER, 'decide_request', { requestId: req.id, approve: true }, t(2, 2));
    expect(b.state.price_change.filter((c) => c.type === 'buy').map((c) => c.centsPerKg)).toEqual([45_00, 46_00]);
  });

  it('warns about a purchase paid at an old price', () => {
    const { b, pedro } = setup();
    b.run(OWNER, 'set_buy_price', { centsPerKg: 47_00 }, t(2));
    b.run(MANAGER, 'purchase', { ticketNo: 'M1-000060', farmerId: pedro, grossKg: 100, moisturePct: 6, priceCentsPerKg: 45_00 }, t(2, 3));
    expect(runChecks(b.state, t(3)).find((c) => c.id === 'purchase_prices')!.ok).toBe(false);
  });
});

describe('haulers paid per kilo', () => {
  it('needs the hauler to accept the rate, then pays 20 centavos per weighed kilo automatically', () => {
    const { b, pedro } = setup();
    const juan = b.run(MANAGER, 'add_worker', { name: 'Juan', kind: 'hauler' }, DAY1);
    const rate = b.state.worker_rate.find((r) => r.workerId === juan)!;
    expect(rate).toMatchObject({ payType: 'per_kg', rateCents: 20, status: 'offered' });
    expect(b.tryRun(OWNER, 'purchase', { ticketNo: 'A1-000070', farmerId: pedro, grossKg: 500, moisturePct: 6, priceCentsPerKg: 45_00, mode: 'pickup', haulerId: juan }, t(2))).toMatchObject({
      ok: false,
      error: 'rate_not_accepted',
    });
    b.run(MANAGER, 'accept_rate', { rateId: rate.id, signature: SIG }, DAY1);
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000071', farmerId: pedro, grossKg: 500, moisturePct: 6, priceCentsPerKg: 45_00, mode: 'pickup', haulerId: juan }, t(2));
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000072', farmerId: pedro, grossKg: 250.5, moisturePct: 6, priceCentsPerKg: 45_00, mode: 'pickup', haulerId: juan }, t(3));
    const pay = workerPay(b.state, t(3)).find((w) => w.worker.id === juan)!;
    expect(pay.hauledG).toBe(750_500);
    expect(pay.earnedCents).toBe(150_10); // 750.5 kg × ₱0.20
    // Hauling is part of the copra's cost.
    expect(stockSummary(b.state).valueCents).toBe(3_377_250 + 150_10);

    // Pay the hauler with an advance taken off.
    const adv = b.run(OWNER, 'advance_create', { partyType: 'worker', partyId: juan, amountCents: 50_00, dueDate: '2027-01-15', repayment: 'pay' }, t(3));
    b.run(OWNER, 'advance_sign', { advanceId: adv, termsText: 'Borrows ₱50.00', borrowerSignature: SIG, ownerSignature: SIG }, t(3));
    b.run(OWNER, 'pay_worker', { workerId: juan, grossCents: 150_10 }, t(4));
    const after = workerPay(b.state, t(4)).find((w) => w.worker.id === juan)!;
    expect(after.dueCents).toBe(0);
    expect(after.advanceOwedCents).toBe(0);
    expect(b.state.money_entry.find((e) => e.category === 'worker_pay')!.amountCents).toBe(100_10);
    expect(b.tryRun(OWNER, 'pay_worker', { workerId: juan, grossCents: 1 }, t(4))).toMatchObject({ ok: false, error: 'too_much' });
    expect(failing(b)).toEqual([]);
  });

  it('sends a manager-set rate that differs from the default to the owners first', () => {
    const { b } = setup();
    const juan = b.run(MANAGER, 'add_worker', { name: 'Juan', kind: 'hauler', rateCents: 25 }, DAY1);
    const rate = b.state.worker_rate.find((r) => r.workerId === juan)!;
    expect(rate.status).toBe('pending');
    expect(b.tryRun(MANAGER, 'accept_rate', { rateId: rate.id, signature: SIG }, DAY1)).toMatchObject({ ok: false, error: 'wrong_state' });
    const req = b.state.request.find((r) => r.refId === rate.id)!;
    b.run(OWNER, 'decide_request', { requestId: req.id, approve: true }, DAY1);
    expect(b.state.worker_rate.find((r) => r.id === rate.id)!.status).toBe('offered');
  });

  it('counts loader day pay in profit but not hauler pay (already in copra cost)', () => {
    const { b } = setup();
    b.run(OWNER, 'set_setting', { key: 'default_daily_cents', value: 500_00 }, DAY1);
    const ben = b.run(OWNER, 'add_worker', { name: 'Ben', kind: 'loader' }, DAY1);
    const rate = b.state.worker_rate.find((r) => r.workerId === ben)!;
    b.run(OWNER, 'accept_rate', { rateId: rate.id, signature: SIG }, DAY1);
    b.run(SITE, 'time_log', { workerId: ben, type: 'in' }, t(2));
    b.run(SITE, 'time_log', { workerId: ben, type: 'in' }, t(3));
    expect(b.tryRun(OWNER, 'pay_worker', { workerId: ben, grossCents: 1_000_01 }, t(5))).toMatchObject({ ok: false, error: 'too_much' });
    b.run(OWNER, 'pay_worker', { workerId: ben, grossCents: 1_000_00 }, t(5));
    expect(monthProfit(b.state, '2026-12').loaderPayCents).toBe(1_000_00);
  });
});

describe('mistakes', () => {
  it('voids a purchase with its payment and advance deduction, so everything goes back', () => {
    const { b, pedro } = setup();
    const adv = b.run(OWNER, 'advance_create', { partyType: 'farmer', partyId: pedro, amountCents: 1_000_00, dueDate: '2027-01-31', repayment: 'sales' }, t(2));
    b.run(OWNER, 'advance_sign', { advanceId: adv, termsText: 'Borrows ₱1,000.00', borrowerSignature: SIG, ownerSignature: SIG }, t(2));
    const before = { cash: cashOnHand(b.state), stock: stockSummary(b.state).onHandG };
    const pid = b.run(MANAGER, 'purchase', { ticketNo: 'M1-000080', farmerId: pedro, grossKg: 100, moisturePct: 6, priceCentsPerKg: 45_00 }, t(3));
    b.run(MANAGER, 'void', { target: 'purchase', targetId: pid, reason: 'wrong farmer' }, t(3, 2));
    expect(cashOnHand(b.state)).toBe(before.cash);
    expect(stockSummary(b.state).onHandG).toBe(before.stock);
    expect(advanceBalances(b.state, t(3))[0]!.balanceCents).toBe(1_000_00);
    expect(b.state.purchase.find((p) => p.id === pid)!.voidReason).toBe('wrong farmer');
    expect(failing(b)).toEqual([]);
  });

  it('lets a manager mark only their own entries from today as a mistake', () => {
    const { b, pedro } = setup();
    const pid = b.run(MANAGER, 'purchase', { ticketNo: 'M1-000090', farmerId: pedro, grossKg: 10, moisturePct: 6, priceCentsPerKg: 45_00 }, t(3));
    expect(b.tryRun(MANAGER, 'void', { target: 'purchase', targetId: pid, reason: 'late' }, t(4))).toMatchObject({ ok: false, error: 'not_allowed' });
    const own = b.run(OWNER, 'purchase', { ticketNo: 'A1-000091', farmerId: pedro, grossKg: 10, moisturePct: 6, priceCentsPerKg: 45_00 }, t(4));
    expect(b.tryRun(MANAGER, 'void', { target: 'purchase', targetId: own, reason: 'x' }, t(4))).toMatchObject({ ok: false, error: 'not_allowed' });
    expect(b.tryRun(OWNER, 'void', { target: 'purchase', targetId: pid, reason: 'late' }, t(4)).ok).toBe(true);
  });

  it('will not void a payment that belongs to a purchase on its own', () => {
    const { b, pedro } = setup();
    const pid = b.run(OWNER, 'purchase', { ticketNo: 'A1-000095', farmerId: pedro, grossKg: 10, moisturePct: 6, priceCentsPerKg: 45_00 }, t(3));
    const e = b.state.money_entry.find((m) => m.linkId === pid)!;
    expect(b.tryRun(OWNER, 'void', { target: 'money_entry', targetId: e.id, reason: 'x' }, t(3))).toMatchObject({ ok: false, error: 'wrong_state' });
  });
});

describe('input checks', () => {
  it('refuses a device clock far ahead of the server', () => {
    const { b, pedro } = setup();
    const r = applyCommand(b.state, { id: 'clock-test-0001', type: 'purchase', at: t(10), payload: { ticketNo: 'A1-000100', farmerId: pedro, grossKg: 10, moisturePct: 6, priceCentsPerKg: 45_00 } }, OWNER, t(9));
    expect(r).toMatchObject({ ok: false, error: 'clock_wrong' });
  });

  it('refuses bad numbers', () => {
    const { b, pedro } = setup();
    expect(b.tryRun(OWNER, 'purchase', { ticketNo: 'A1-000101', farmerId: pedro, grossKg: -5, moisturePct: 6, priceCentsPerKg: 45_00 }, t(2))).toMatchObject({ ok: false, error: 'bad_input' });
    expect(b.tryRun(OWNER, 'purchase', { ticketNo: 'bad ticket', farmerId: pedro, grossKg: 5, moisturePct: 6, priceCentsPerKg: 45_00 }, t(2))).toMatchObject({ ok: false, error: 'bad_input' });
    expect(b.tryRun(OWNER, 'cash_out', { category: 'give_cash', amountCents: 100, toHolder: 'nobody' }, t(2))).toMatchObject({ ok: false, error: 'not_found' });
  });
});

describe('prices per farmer, pickup or delivered', () => {
  it('uses the default price for delivered copra until a farmer has their own price', () => {
    const { b, pedro } = setup();
    expect(priceFor(b.state, pedro, 'delivered', t(2))).toEqual({ centsPerKg: 45_00, source: 'default' });
    // A pickup price has no default: it is asked for once.
    expect(priceFor(b.state, pedro, 'pickup', t(2))).toBeNull();
  });

  it('remembers a price changed on the Buy screen for that farmer and way of buying', () => {
    const { b, pedro } = setup();
    b.run(MANAGER, 'purchase', { ticketNo: 'M1-000200', farmerId: pedro, grossKg: 100, moisturePct: 6, priceCentsPerKg: 43_50, mode: 'pickup', setFarmerPrice: true }, t(2));
    b.run(MANAGER, 'purchase', { ticketNo: 'M1-000201', farmerId: pedro, grossKg: 100, moisturePct: 6, priceCentsPerKg: 46_00, mode: 'delivered', setFarmerPrice: true }, t(3));
    expect(priceFor(b.state, pedro, 'pickup', t(4))).toEqual({ centsPerKg: 43_50, source: 'farmer' });
    expect(priceFor(b.state, pedro, 'delivered', t(4))).toEqual({ centsPerKg: 46_00, source: 'farmer' });
    expect(usualMode(b.state, pedro)).toBe('delivered');
    // The manager set it with no approval, and it is logged with who and when.
    expect(b.state.request).toHaveLength(0);
    expect(farmerPriceHistory(b.state, pedro).map((c) => [c.mode, c.centsPerKg, c.changedBy])).toEqual([
      ['delivered', 46_00, MANAGER.userId],
      ['pickup', 43_50, MANAGER.userId],
    ]);
    // Another farmer still gets the default.
    const maria = b.run(OWNER, 'add_farmer', { name: 'Maria' }, t(4));
    expect(priceFor(b.state, maria, 'delivered', t(4))?.centsPerKg).toBe(45_00);
    expect(failing(b)).toEqual([]);
  });

  it('pays the hauler only on pickups and shows the real cost per kilo of each way', () => {
    const { b, pedro } = setup();
    const juan = b.run(OWNER, 'add_worker', { name: 'Juan', kind: 'hauler' }, DAY1);
    b.run(OWNER, 'accept_rate', { rateId: b.state.worker_rate.find((r) => r.workerId === juan)!.id, signature: SIG }, DAY1);
    expect(
      b.tryRun(OWNER, 'purchase', { ticketNo: 'A1-000210', farmerId: pedro, grossKg: 100, moisturePct: 6, priceCentsPerKg: 45_00, mode: 'delivered', haulerId: juan }, t(2)),
    ).toMatchObject({ ok: false, error: 'bad_input' });
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000211', farmerId: pedro, grossKg: 1000, moisturePct: 6, priceCentsPerKg: 44_00, mode: 'pickup', haulerId: juan, setFarmerPrice: true }, t(2));
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000212', farmerId: pedro, grossKg: 1000, moisturePct: 6, priceCentsPerKg: 45_00, mode: 'delivered' }, t(3));
    const [delivered, pickup] = buyingByMode(b.state);
    expect(delivered).toMatchObject({ purchases: 1, costPerNetKgCents: 45_00 });
    // ₱44.00 to the farmer + ₱0.20 hauling = ₱44.20 a kilo.
    expect(pickup).toMatchObject({ purchases: 1, haulCents: 200_00, costPerNetKgCents: 44_20, pricePerNetKgCents: 44_00 });
    const row = farmerPrices(b.state, t(4)).find((f) => f.farmerId === pedro)!;
    expect(row).toMatchObject({ deliveredCents: 45_00, pickupCents: 44_00, ownPrice: true, purchases: 2 });
    expect(failing(b)).toEqual([]);
  });

  it('warns when a purchase uses a price other than the one on record, unless it was changed on purpose', () => {
    const { b, pedro } = setup();
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000220', farmerId: pedro, grossKg: 10, moisturePct: 6, priceCentsPerKg: 40_00, mode: 'delivered' }, t(2));
    expect(runChecks(b.state, t(3)).find((c) => c.id === 'purchase_prices')!.ok).toBe(false);
    const { b: b2, pedro: p2 } = setup();
    b2.run(OWNER, 'purchase', { ticketNo: 'A1-000221', farmerId: p2, grossKg: 10, moisturePct: 6, priceCentsPerKg: 40_00, mode: 'delivered', setFarmerPrice: true }, t(2));
    expect(runChecks(b2.state, t(3)).find((c) => c.id === 'purchase_prices')!.ok).toBe(true);
  });
});
