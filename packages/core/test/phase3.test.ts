import { describe, expect, it } from 'vitest';
import {
  alerts,
  countResult,
  deliveryLoaderPay,
  deliveryReport,
  dryingResult,
  farmerStatement,
  runChecks,
  stockSummary,
  type Actor,
} from '../src/index';
import { Books, MANAGER, OWNER, SIG, SITE } from './helpers';

const DAY1 = '2026-12-01T01:00:00.000Z';
const t = (day: number, hour = 1) => `2026-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00.000Z`;
const SALT = 'c2FsdHNhbHRzYWx0c2FsdA';
const HASH = 'aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g';

function failing(b: Books, at = t(28)) {
  return runChecks(b.state, at).filter((c) => !c.ok);
}

function setup() {
  const b = new Books();
  b.run(OWNER, 'cash_in', { category: 'capital_in', amountCents: 500_000_00 }, DAY1);
  b.run(OWNER, 'set_buy_price', { centsPerKg: 45_00 }, DAY1);
  b.run(OWNER, 'set_setting', { key: 'default_daily_cents', value: 500_00 }, DAY1);
  const pedro = b.run(OWNER, 'add_farmer', { name: 'Pedro Santos' }, DAY1);
  const mill = b.run(OWNER, 'add_buyer', { name: 'Mill A' }, DAY1);
  return { b, pedro, mill };
}

function addLoader(b: Books, name: string, staff: Actor = MANAGER): string {
  if (!b.state.pin.some((p) => p.id === staff.userId)) b.run(staff, 'set_pin', { kind: 'staff', salt: SALT, hash: HASH }, DAY1);
  const id = b.run(SITE, 'add_worker', { staffId: staff.userId, name, kind: 'loader' }, DAY1);
  const rate = b.state.worker_rate.find((r) => r.workerId === id)!;
  b.run(SITE, 'accept_rate', { rateId: rate.id, signature: SIG }, DAY1);
  return id;
}

describe('drying', () => {
  it('takes the dried-off weight out of the stock and keeps the cost', () => {
    const { b, pedro } = setup();
    // ₱45/kg on net kilos: 1,000 kg at 12% is 920 kg net, ₱41,400.
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000001', farmerId: pedro, grossKg: 1000, moisturePct: 12, priceCentsPerKg: 45_00 }, t(2));
    const before = stockSummary(b.state);
    expect(before).toMatchObject({ onHandG: 1_000_000, valueCents: 41_400_00, avgMoistureTenths: 120 });

    // The manager starts a batch; moisture going in is the bodega's average unless typed.
    const batch = b.run(MANAGER, 'drying_start', { inKg: 1000 }, t(2, 3));
    expect(b.state.drying[0]).toMatchObject({ inG: 1_000_000, inMoistureTenths: 120, outG: null });
    expect(stockSummary(b.state).onHandG).toBe(1_000_000); // nothing changes while drying
    expect(b.tryRun(MANAGER, 'drying_done', { batchId: batch, outKg: 1001, moisturePct: 6 }, t(3))).toMatchObject({ ok: false, error: 'bad_input' });

    b.run(MANAGER, 'drying_done', { batchId: batch, outKg: 930, moisturePct: 6 }, t(3));
    const r = dryingResult(b.state.drying[0]!);
    // 1,000 kg at 12% dried to 6% should weigh about 936 kg: 6 kg are not explained by drying.
    expect(r).toMatchObject({ expectedOutG: 936_170, unexplainedG: 6_170, lostG: 70_000 });
    const after = stockSummary(b.state);
    expect(after).toMatchObject({ onHandG: 930_000, driedG: -70_000, valueCents: 41_400_00, avgMoistureTenths: 60 });
    expect(after.avgCentsPerKg).toBe(44_52); // ₱41,400 ÷ 930 kg
    expect(b.tryRun(MANAGER, 'drying_done', { batchId: batch, outKg: 930, moisturePct: 6 }, t(3))).toMatchObject({ ok: false, error: 'wrong_state' });
    expect(failing(b)).toEqual([]);

    // A truck of all of it costs the whole ₱41,400.
    const mill = b.state.buyer[0]!.id;
    const d = b.run(OWNER, 'delivery_load', { ticketNo: 'A1-000002', buyerId: mill, loadedKg: 930 }, t(4));
    expect(stockSummary(b.state).deliveryCosts.get(d)!.costCents).toBe(41_400_00);

    // Marking the batch a mistake puts the weight back.
    b.run(OWNER, 'void', { target: 'drying', targetId: batch, reason: 'wrong weights' }, t(5));
    expect(stockSummary(b.state).onHandG).toBe(70_000);
  });
});

describe('stock counts', () => {
  it('records the difference, tells the owners, and uses the count only when an owner says so', () => {
    const { b, pedro } = setup();
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000001', farmerId: pedro, grossKg: 500, moisturePct: 6, priceCentsPerKg: 45_00 }, t(2));
    const count = b.run(MANAGER, 'stock_count', { countedKg: 490, note: 'one sack wet' }, t(6));
    const c = b.state.stock_count[0]!;
    expect(c).toMatchObject({ countedG: 490_000, systemG: 500_000, acceptedAt: null });
    expect(countResult(c)).toMatchObject({ diffG: -10_000, diffTenths: -20 });
    expect(stockSummary(b.state).onHandG).toBe(500_000); // not used yet
    expect(alerts(b.state, t(6), { id: OWNER.userId, role: 'owner' }).some((a) => a.kind === 'stock_count_off')).toBe(true);
    expect(alerts(b.state, t(6), { id: MANAGER.userId, role: 'manager' }).some((a) => a.kind === 'stock_count_off')).toBe(false);

    expect(b.tryRun(MANAGER, 'stock_count_accept', { countId: count }, t(6))).toMatchObject({ ok: false, error: 'not_allowed' });
    b.run(OWNER, 'stock_count_accept', { countId: count }, t(6, 2));
    const s = stockSummary(b.state);
    expect(s).toMatchObject({ onHandG: 490_000, countedG: -10_000, valueCents: 22_500_00 });
    expect(alerts(b.state, t(6)).some((a) => a.kind === 'stock_count_off')).toBe(false);
    expect(failing(b)).toEqual([]);
  });

  it('keeps what the records said when the count was made, even if a purchase syncs later', () => {
    const { b, pedro } = setup();
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000001', farmerId: pedro, grossKg: 300, moisturePct: 6, priceCentsPerKg: 45_00 }, t(2));
    b.run(OWNER, 'stock_count', { countedKg: 300 }, t(3));
    // A purchase made after the count does not change that count's records number.
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000002', farmerId: pedro, grossKg: 100, moisturePct: 6, priceCentsPerKg: 45_00 }, t(4));
    expect(b.state.stock_count[0]!.systemG).toBe(300_000);
  });
});

describe('margin per delivery', () => {
  it('shares each loader\'s day pay across the trucks they loaded that day', () => {
    const { b, pedro, mill } = setup();
    const ben = addLoader(b, 'Ben');
    const carlo = addLoader(b, 'Carlo');
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000001', farmerId: pedro, grossKg: 2000, moisturePct: 6, priceCentsPerKg: 45_00 }, t(2));
    const a = b.run(MANAGER, 'delivery_plan', { ticketNo: 'M1-000001', buyerId: mill, plannedDate: '2026-12-03' }, t(2));
    const bb = b.run(MANAGER, 'delivery_plan', { ticketNo: 'M1-000002', buyerId: mill, plannedDate: '2026-12-03' }, t(2));
    const jobA = b.state.loading_job.find((j) => j.deliveryId === a)!.id;
    const jobB = b.state.loading_job.find((j) => j.deliveryId === bb)!.id;
    for (const w of [ben, carlo]) b.run(SITE, 'time_log', { workerId: w, type: 'in' }, t(3, 0));
    b.run(SITE, 'loading_done', { workerId: ben, jobId: jobA }, t(3, 3));
    b.run(SITE, 'loading_done', { workerId: ben, jobId: jobB }, t(3, 6));
    b.run(SITE, 'loading_done', { workerId: carlo, jobId: jobA }, t(3, 6));
    const pay = deliveryLoaderPay(b.state);
    expect(pay.get(a)).toBe(750_00); // Ben's half day share + Carlo's whole day
    expect(pay.get(bb)).toBe(250_00);

    b.run(MANAGER, 'delivery_load', { deliveryId: a, loadedKg: 1000, haulingCents: 1_000_00 }, t(3, 7));
    b.run(MANAGER, 'delivery_settle', { deliveryId: a, buyerGrossKg: 995, buyerMoisturePct: 6, priceCentsPerKg: 52_00, receivedCents: 51_740_00 }, t(4));
    const r = deliveryReport(b.state, a)!;
    // ₱51,740 received − ₱45,000 copra − ₱1,000 trucking − ₱750 loaders = ₱4,990.
    expect(r).toMatchObject({ costCents: 45_000_00, loaderPayCents: 750_00, marginCents: 4_990_00, weightDiffG: 5_000 });
    expect(r.crew.map((c) => c.workerId).sort()).toEqual([ben, carlo].sort());
    expect(failing(b)).toEqual([]);
  });
});

describe('farmer statements', () => {
  it('lists what a farmer sold, what was paid, and their advances with interest', () => {
    const { b, pedro } = setup();
    const adv = b.run(OWNER, 'advance_create', { partyType: 'farmer', partyId: pedro, amountCents: 1_000_00, dueDate: '2026-12-31', repayment: 'sales' }, t(1));
    b.run(OWNER, 'advance_sign', { advanceId: adv, termsText: 'Total ₱1,010.00', borrowerSignature: SIG, ownerSignature: SIG, interestType: 'month', interestRateBp: 100, interestStart: '2026-12-01' }, t(1));
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000001', farmerId: pedro, grossKg: 100, moisturePct: 6, priceCentsPerKg: 45_00, advanceDeductCents: 500_00 }, t(3));
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000002', farmerId: pedro, grossKg: 200, moisturePct: 12, priceCentsPerKg: 45_00, advanceDeductCents: 0 }, t(10));
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000003', farmerId: pedro, grossKg: 50, moisturePct: 6, priceCentsPerKg: 45_00, advanceDeductCents: 0 }, '2027-01-02T01:00:00.000Z');
    const s = farmerStatement(b.state, pedro, '2026-12-01', '2026-12-31', t(20));
    expect(s.purchases).toHaveLength(2);
    expect(s).toMatchObject({ grossG: 300_000, netG: 284_000, amountCents: 12_780_00, advanceDeductedCents: 500_00, cashPaidCents: 12_280_00, advanceOwedCents: 510_00 });
    expect(s.advances[0]).toMatchObject({ totalDueCents: 1_010_00, interestPaidCents: 10_00, principalPaidCents: 490_00 });
  });
});
