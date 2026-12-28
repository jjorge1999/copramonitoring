import { describe, expect, it } from 'vitest';
import {
  advanceBalances,
  advancesOwed,
  alerts,
  interestFor,
  interestReceived,
  monthProfit,
  myRecord,
  paySheet,
  runChecks,
  tabletJobs,
  weekStartFor,
  workDays,
  workerPay,
  yearlyRateBp,
  type Actor,
} from '../src/index';
import { Books, MANAGER, OWNER, SIG, SITE } from './helpers';

const DAY1 = '2026-12-01T01:00:00.000Z';
/** UTC hour; Manila is 8 hours ahead, so hour 1 is 9:00 AM and hour 9 is 5:00 PM. */
const t = (day: number, hour = 1, min = 0) => `2026-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}:00.000Z`;
const SALT = 'c2FsdHNhbHRzYWx0c2FsdA';
const HASH = 'aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g';

function failing(b: Books, at = t(28)) {
  return runChecks(b.state, at).filter((c) => !c.ok);
}

function setup() {
  const b = new Books();
  b.run(OWNER, 'cash_in', { category: 'capital_in', amountCents: 200_000_00 }, DAY1);
  b.run(OWNER, 'set_buy_price', { centsPerKg: 45_00 }, DAY1);
  b.run(OWNER, 'set_setting', { key: 'default_daily_cents', value: 500_00 }, DAY1);
  const pedro = b.run(OWNER, 'add_farmer', { name: 'Pedro Santos' }, DAY1);
  const mill = b.run(OWNER, 'add_buyer', { name: 'Mill A', truckloadKg: 5000 }, DAY1);
  return { b, pedro, mill };
}

/** Manager sets a tablet PIN on their phone, then adds a loader on the tablet; the loader picks a PIN and accepts the rate. */
function addLoader(b: Books, name: string, at = DAY1, staff: Actor = MANAGER): string {
  if (!b.state.pin.some((p) => p.id === staff.userId)) b.run(staff, 'set_pin', { kind: 'staff', salt: SALT, hash: HASH }, at);
  const id = b.run(SITE, 'add_worker', { staffId: staff.userId, name, kind: 'loader' }, at);
  b.run(SITE, 'set_pin', { kind: 'loader', staffId: staff.userId, workerId: id, salt: SALT, hash: HASH }, at);
  const rate = b.state.worker_rate.find((r) => r.workerId === id && r.status === 'offered')!;
  b.run(SITE, 'accept_rate', { rateId: rate.id, signature: SIG }, at);
  return id;
}

function signAdvance(b: Books, partyType: 'farmer' | 'worker', partyId: string, amountCents: number, due: string, repayment: string, at: string, interest?: { interestType: string; interestRateBp: number }) {
  const adv = b.run(OWNER, 'advance_create', { partyType, partyId, amountCents, dueDate: due, repayment }, at);
  const total = amountCents + interestFor(amountCents, { type: (interest?.interestType ?? 'none') as 'none', rateBp: interest?.interestRateBp ?? 0, start: at.slice(0, 10), due });
  const txt = `₱${Math.floor(total / 100).toLocaleString('en-US')}.${String(total % 100).padStart(2, '0')}`;
  b.run(OWNER, 'advance_sign', { advanceId: adv, termsText: `Total due ${txt}`, borrowerSignature: SIG, ownerSignature: SIG, ...(interest ?? {}) }, at);
  return adv;
}

describe('interest on advances', () => {
  it("lets the manager take the farmer's signature once an owner approved, on the owner's interest", () => {
    const { b, pedro } = setup();
    const adv = b.run(MANAGER, 'advance_create', { partyType: 'farmer', partyId: pedro, amountCents: 3_000_00, dueDate: '2027-01-30', repayment: 'sales' }, t(1));
    const req = b.state.request.find((r) => r.refId === adv)!;
    // Not approved yet: the manager cannot hand it over.
    expect(b.tryRun(MANAGER, 'advance_sign', { advanceId: adv, termsText: '₱3,000.00', borrowerSignature: SIG }, t(1))).toMatchObject({ ok: false, error: 'wrong_state' });
    // The owner approves with 1% a month.
    b.run(OWNER, 'decide_request', { requestId: req.id, approve: true, interestType: 'month', interestRateBp: 100 }, t(1));
    expect(b.state.advance.find((x) => x.id === adv)).toMatchObject({ status: 'approved', interestType: 'month', interestRateBp: 100 });
    // The total on the terms must include the owner's interest.
    expect(b.tryRun(MANAGER, 'advance_sign', { advanceId: adv, termsText: 'Total ₱3,000.00', borrowerSignature: SIG }, t(1))).toMatchObject({ ok: false, error: 'bad_input', detail: 'termsText' });
    b.run(MANAGER, 'advance_sign', { advanceId: adv, termsText: 'Total due ₱3,060.00', borrowerSignature: SIG }, t(1));
    const a = b.state.advance.find((x) => x.id === adv)!;
    expect(a).toMatchObject({ status: 'active', interestCents: 60_00, interestStart: '2026-12-01', givenBy: MANAGER.userId, signedBy: MANAGER.userId, ownerSignature: null, decidedBy: OWNER.userId });
    expect(a.borrowerSignature).toBe(SIG);
    // The cash came out of the manager's hands.
    expect(b.state.money_entry.find((e) => e.linkId === adv)).toMatchObject({ amountCents: 3_000_00, fromHolder: MANAGER.userId });
    expect(advancesOwed(b.state, t(2))).toBe(3_060_00);
  });

  it('an owner can still sign with the farmer, and the approval interest can be changed there', () => {
    const { b, pedro } = setup();
    const adv = b.run(MANAGER, 'advance_create', { partyType: 'farmer', partyId: pedro, amountCents: 3_000_00, dueDate: '2027-01-30', repayment: 'sales' }, t(1));
    const req = b.state.request.find((r) => r.refId === adv)!;
    b.run(OWNER, 'decide_request', { requestId: req.id, approve: true, interestType: 'month', interestRateBp: 100 }, t(1));
    b.run(OWNER, 'advance_sign', { advanceId: adv, termsText: 'Total due ₱3,000.00', borrowerSignature: SIG, ownerSignature: SIG }, t(1));
    expect(b.state.advance.find((x) => x.id === adv)).toMatchObject({ status: 'active', interestType: 'none', interestCents: 0, givenBy: OWNER.userId, ownerSignature: SIG });
  });

  it('works out simple interest for the term, rounded to the centavo', () => {
    const term = (type: 'month' | 'year', rateBp: number, due: string) => ({ type, rateBp, start: '2026-12-01', due });
    expect(interestFor(3_000_00, term('month', 100, '2026-12-31'))).toBe(30_00); // 1% a month, 30 days
    expect(interestFor(3_000_00, term('month', 100, '2027-01-30'))).toBe(60_00); // 60 days
    expect(interestFor(3_000_00, term('month', 100, '2027-01-15'))).toBe(45_00); // 45 days
    expect(interestFor(10_000_00, term('year', 1200, '2027-12-01'))).toBe(1_200_00); // 12% a year, 365 days
    expect(interestFor(45_00, term('month', 100, '2026-12-02'))).toBe(2); // 1.5 centavos rounds up
    expect(interestFor(3_000_00, { type: 'none', rateBp: 0, start: '2026-12-01', due: '2027-12-01' })).toBe(0);
    expect(yearlyRateBp('month', 150)).toBe(1800);
  });

  it('puts the total with interest on the signed agreement and collects it', () => {
    const { b, pedro } = setup();
    const adv = b.run(MANAGER, 'advance_create', { partyType: 'farmer', partyId: pedro, amountCents: 3_000_00, dueDate: '2027-01-30', repayment: 'sales' }, t(1));
    const req = b.state.request.find((r) => r.refId === adv)!;
    b.run(OWNER, 'decide_request', { requestId: req.id, approve: true }, t(1));
    // The manager cannot sign for an owner, or set interest the owner did not set.
    expect(b.tryRun(MANAGER, 'advance_sign', { advanceId: adv, termsText: '₱3,060.00', borrowerSignature: SIG, ownerSignature: SIG, interestType: 'month', interestRateBp: 100 }, t(1))).toMatchObject({ ok: false, error: 'bad_input', detail: 'ownerSignature' });
    expect(b.tryRun(MANAGER, 'advance_sign', { advanceId: adv, termsText: '₱3,060.00', borrowerSignature: SIG, interestType: 'month', interestRateBp: 100 }, t(1))).toMatchObject({ ok: false, error: 'bad_input', detail: 'interest' });
    // Terms that do not show the total with interest are refused.
    expect(b.tryRun(OWNER, 'advance_sign', { advanceId: adv, termsText: 'Borrows ₱3,000.00', borrowerSignature: SIG, ownerSignature: SIG, interestType: 'month', interestRateBp: 100 }, t(1))).toMatchObject({
      ok: false,
      error: 'bad_input',
      detail: 'termsText',
    });
    // 1% a month from Dec 1 to Jan 30 (60 days) on ₱3,000 = ₱60.
    b.run(OWNER, 'advance_sign', { advanceId: adv, termsText: 'Total due ₱3,060.00', borrowerSignature: SIG, ownerSignature: SIG, interestType: 'month', interestRateBp: 100 }, t(1));
    const a = b.state.advance.find((x) => x.id === adv)!;
    expect(a).toMatchObject({ interestType: 'month', interestRateBp: 100, interestStart: '2026-12-01', interestCents: 60_00, status: 'active' });
    // Only the ₱3,000 left the cash box.
    expect(b.state.money_entry.find((e) => e.linkId === adv && e.category === 'farmer_advance')!.amountCents).toBe(3_000_00);
    expect(advancesOwed(b.state, t(2))).toBe(3_060_00);

    // A copra sale of ₱4,500 takes the whole ₱3,060 off.
    const pid = b.run(OWNER, 'purchase', { ticketNo: 'A1-000001', farmerId: pedro, grossKg: 100, moisturePct: 6, priceCentsPerKg: 45_00 }, t(5));
    const p = b.state.purchase.find((x) => x.id === pid)!;
    expect(p).toMatchObject({ amountCents: 4_500_00, advanceDeductedCents: 3_060_00, cashPaidCents: 1_440_00 });
    const bal = advanceBalances(b.state, t(5))[0]!;
    expect(bal).toMatchObject({ totalDueCents: 3_060_00, repaidCents: 3_060_00, interestPaidCents: 60_00, principalPaidCents: 3_000_00, balanceCents: 0 });
    // The interest is income this month.
    expect(interestReceived(b.state, '2026-12')).toBe(60_00);
    expect(monthProfit(b.state, '2026-12').interestCents).toBe(60_00);
    expect(failing(b)).toEqual([]);
  });

  it('pays interest first, and allows cash repayment up to the total', () => {
    const { b, pedro } = setup();
    const adv = signAdvance(b, 'farmer', pedro, 1_000_00, '2027-01-30', 'cash', t(1), { interestType: 'year', interestRateBp: 1200 });
    const total = 1_000_00 + interestFor(1_000_00, { type: 'year', rateBp: 1200, start: '2026-12-01', due: '2027-01-30' });
    expect(total).toBe(1_019_73); // ₱1,000 × 12% × 60/365 = ₱19.73
    b.run(OWNER, 'advance_repay_cash', { advanceId: adv, amountCents: 10_00 }, t(10));
    expect(interestReceived(b.state, '2026-12')).toBe(10_00);
    expect(advanceBalances(b.state, t(10))[0]!.balanceCents).toBe(total - 10_00);
    expect(b.tryRun(OWNER, 'advance_repay_cash', { advanceId: adv, amountCents: total - 10_00 + 1 }, t(11))).toMatchObject({ ok: false, error: 'too_much' });
    b.run(OWNER, 'advance_repay_cash', { advanceId: adv, amountCents: total - 10_00 }, '2027-01-05T01:00:00.000Z');
    expect(interestReceived(b.state, '2027-01')).toBe(9_73);
    expect(advanceBalances(b.state, '2027-01-05T01:00:00.000Z')[0]!.balanceCents).toBe(0);
    expect(failing(b, '2027-01-05T01:00:00.000Z')).toEqual([]);
  });

  it('refuses a rate above the limit or an interest start after the due date', () => {
    const { b, pedro } = setup();
    const adv = b.run(OWNER, 'advance_create', { partyType: 'farmer', partyId: pedro, amountCents: 1_000_00, dueDate: '2026-12-31', repayment: 'cash' }, t(1));
    const base = { advanceId: adv, termsText: '₱1,000.00', borrowerSignature: SIG, ownerSignature: SIG };
    expect(b.tryRun(OWNER, 'advance_sign', { ...base, interestType: 'month', interestRateBp: 1001 }, t(1))).toMatchObject({ ok: false, error: 'bad_input' });
    expect(b.tryRun(OWNER, 'advance_sign', { ...base, interestType: 'month', interestRateBp: 100, interestStart: '2027-01-02' }, t(1))).toMatchObject({ ok: false, error: 'bad_input' });
    // No interest: the total is the amount.
    b.run(OWNER, 'advance_sign', base, t(1));
    expect(b.state.advance.find((a) => a.id === adv)).toMatchObject({ interestType: 'none', interestCents: 0 });
  });
});

describe('site tablet', () => {
  it('only does loader work, and loader taps only come from the tablet', () => {
    const { b, pedro } = setup();
    expect(b.tryRun(SITE, 'purchase', { ticketNo: 'T1-000001', farmerId: pedro, grossKg: 10, moisturePct: 6, priceCentsPerKg: 45_00 }, t(2))).toMatchObject({ ok: false, error: 'not_allowed' });
    expect(b.tryRun(SITE, 'pay_week', { workerId: 'x', weekStart: '2026-11-30' }, t(2))).toMatchObject({ ok: false, error: 'not_allowed' });
    const ben = addLoader(b, 'Ben');
    expect(b.tryRun(MANAGER, 'time_log', { workerId: ben, type: 'in' }, t(2))).toMatchObject({ ok: false, error: 'not_allowed' });
  });

  it('lets the manager add a loader on the tablet only after setting a tablet PIN', () => {
    const { b } = setup();
    expect(b.tryRun(SITE, 'add_worker', { staffId: MANAGER.userId, name: 'Ben', kind: 'loader' }, DAY1)).toMatchObject({ ok: false, error: 'not_allowed' });
    b.run(MANAGER, 'set_pin', { kind: 'staff', salt: SALT, hash: HASH }, DAY1);
    expect(b.state.pin.find((p) => p.id === MANAGER.userId)).toMatchObject({ kind: 'staff', setBy: MANAGER.userId });
    // Not a hauler, and not for someone who is not staff.
    expect(b.tryRun(SITE, 'add_worker', { staffId: MANAGER.userId, name: 'Juan', kind: 'hauler' }, DAY1)).toMatchObject({ ok: false, error: 'not_allowed' });
    expect(b.tryRun(SITE, 'add_worker', { staffId: SITE.userId, name: 'Ben', kind: 'loader' }, DAY1)).toMatchObject({ ok: false, error: 'not_found' });

    const ben = b.run(SITE, 'add_worker', { staffId: MANAGER.userId, name: 'Ben', kind: 'loader' }, DAY1);
    expect(b.state.worker.find((w) => w.id === ben)!.createdBy).toBe(MANAGER.userId);
    expect(b.state.worker_rate.find((r) => r.workerId === ben)).toMatchObject({ status: 'offered', rateCents: 500_00, setBy: MANAGER.userId });
    // A different rate from the manager goes to the owners first.
    const carlo = b.run(SITE, 'add_worker', { staffId: MANAGER.userId, name: 'Carlo', kind: 'loader', rateCents: 550_00 }, DAY1);
    expect(b.state.worker_rate.find((r) => r.workerId === carlo)!.status).toBe('pending');
    expect(b.state.request.some((r) => r.type === 'worker_rate' && r.status === 'pending')).toBe(true);

    // The loader picks a PIN, and the manager can reset it.
    b.run(SITE, 'set_pin', { kind: 'loader', staffId: MANAGER.userId, workerId: ben, salt: SALT, hash: HASH }, DAY1);
    b.run(SITE, 'set_pin', { kind: 'loader', staffId: MANAGER.userId, workerId: ben, salt: SALT, hash: 'bmV3bmV3bmV3bmV3bmV3bmV3bmV3bmV3bmV3bmV3bmV3' }, t(2));
    expect(b.state.pin.filter((p) => p.id === ben)).toHaveLength(1);
    expect(b.state.pin.find((p) => p.id === ben)!.hash).toBe('bmV3bmV3bmV3bmV3bmV3bmV3bmV3bmV3bmV3bmV3bmV3');
    // A phone cannot set a loader's PIN.
    expect(b.tryRun(MANAGER, 'set_pin', { kind: 'loader', staffId: MANAGER.userId, workerId: ben, salt: SALT, hash: HASH }, t(2))).toMatchObject({ ok: false, error: 'not_allowed' });
  });

  it('needs the rate accepted before the first time in', () => {
    const { b } = setup();
    b.run(MANAGER, 'set_pin', { kind: 'staff', salt: SALT, hash: HASH }, DAY1);
    const ben = b.run(SITE, 'add_worker', { staffId: MANAGER.userId, name: 'Ben', kind: 'loader' }, DAY1);
    expect(b.tryRun(SITE, 'time_log', { workerId: ben, type: 'in' }, t(2))).toMatchObject({ ok: false, error: 'rate_not_accepted' });
    const rate = b.state.worker_rate.find((r) => r.workerId === ben)!;
    b.run(SITE, 'accept_rate', { rateId: rate.id, signature: SIG }, t(2));
    b.run(SITE, 'time_log', { workerId: ben, type: 'in' }, t(2, 1, 5));
  });

  it('turns taps into days worked, with lunch and breaks as plain entries', () => {
    const { b } = setup();
    const ben = addLoader(b, 'Ben');
    b.run(SITE, 'time_log', { workerId: ben, type: 'in' }, t(2, 0)); // 8:00
    b.run(SITE, 'time_log', { workerId: ben, type: 'lunch' }, t(2, 4)); // 12:00
    b.run(SITE, 'time_log', { workerId: ben, type: 'back' }, t(2, 5)); // 1:00
    b.run(SITE, 'time_log', { workerId: ben, type: 'break' }, t(2, 7)); // 3:00
    b.run(SITE, 'time_log', { workerId: ben, type: 'back' }, t(2, 7, 15));
    b.run(SITE, 'time_log', { workerId: ben, type: 'out' }, t(2, 9)); // 5:00
    b.run(SITE, 'time_log', { workerId: ben, type: 'in' }, t(3, 0));
    const days = workDays(b.state, ben, '2026-11-30', '2026-12-06');
    expect(days).toHaveLength(2);
    expect(days[0]).toMatchObject({ date: '2026-12-02', minutesOnSite: 540, lunchMinutes: 60, breakMinutes: 15, rateCents: 500_00 });
    expect(days[1]).toMatchObject({ date: '2026-12-03', outAt: null, rateCents: 500_00 });
    // A day with no time out shows for the manager to fix, once it is over.
    expect(alerts(b.state, t(4)).some((a) => a.kind === 'time_out_missing' && a.refId === ben)).toBe(true);
    b.run(MANAGER, 'fix_time', { workerId: ben, type: 'out', date: '2026-12-03', time: '17:00', note: 'Forgot to tap out' }, t(4));
    const fixed = b.state.time_log.find((l) => l.addedBy === MANAGER.userId)!;
    expect(fixed).toMatchObject({ type: 'out', at: '2026-12-03T09:00:00.000Z', note: 'Forgot to tap out' });
    expect(alerts(b.state, t(4)).some((a) => a.kind === 'time_out_missing')).toBe(false);
    // A fix cannot be in the future.
    expect(b.tryRun(MANAGER, 'fix_time', { workerId: ben, type: 'out', date: '2026-12-05', time: '17:00', note: 'x' }, t(4))).toMatchObject({ ok: false, error: 'bad_input' });
  });

  it('pays each day at the rate accepted before that day', () => {
    const { b } = setup();
    const ben = addLoader(b, 'Ben');
    b.run(SITE, 'time_log', { workerId: ben, type: 'in' }, t(1, 2));
    b.run(OWNER, 'set_worker_rate', { workerId: ben, rateCents: 600_00 }, t(1, 9));
    // Not counted until Ben accepts it.
    b.run(SITE, 'time_log', { workerId: ben, type: 'in' }, t(2, 1));
    const offer = b.state.worker_rate.find((r) => r.workerId === ben && r.status === 'offered')!;
    b.run(SITE, 'accept_rate', { rateId: offer.id, signature: SIG }, t(2, 3));
    b.run(SITE, 'time_log', { workerId: ben, type: 'in' }, t(3, 1));
    expect(workDays(b.state, ben, '2026-11-30', '2026-12-06').map((d) => d.rateCents)).toEqual([500_00, 500_00, 600_00]);
  });
});

describe('loading jobs', () => {
  it('makes a job from each planned truck, and loaders mark it done on the tablet', () => {
    const { b, mill } = setup();
    const ben = addLoader(b, 'Ben');
    const del = b.run(MANAGER, 'delivery_plan', { ticketNo: 'M1-000001', buyerId: mill, plannedDate: '2026-12-03', targetKg: 5000 }, t(2));
    const job = b.state.loading_job.find((j) => j.deliveryId === del)!;
    expect(job).toMatchObject({ date: '2026-12-03', description: 'Mill A', targetKg: 5000 });
    const other = b.run(MANAGER, 'loading_job_add', { description: 'Unload pickup from Pedro', sacks: 40 }, t(2));
    expect(tabletJobs(b.state, t(2)).map((j) => j.id)).toEqual([other, job.id]);
    b.run(SITE, 'loading_done', { workerId: ben, jobId: job.id }, t(3));
    expect(b.tryRun(SITE, 'loading_done', { workerId: ben, jobId: job.id }, t(3))).toMatchObject({ ok: false, error: 'wrong_state' });
    expect(b.state.loading_job_crew).toHaveLength(1);
    // Loading a truck that was not planned also makes a job.
    const d2 = b.run(OWNER, 'delivery_load', { ticketNo: 'A1-000002', buyerId: mill, loadedKg: 100 }, t(3));
    expect(b.state.loading_job.some((j) => j.deliveryId === d2)).toBe(true);
  });
});

describe('weekly pay sheet', () => {
  it('uses the owners\' first day of the week', () => {
    expect(weekStartFor('2026-12-02', 1)).toBe('2026-11-30'); // Monday
    expect(weekStartFor('2026-11-30', 1)).toBe('2026-11-30');
    expect(weekStartFor('2026-12-02', 6)).toBe('2026-11-28'); // Saturday
    expect(weekStartFor('2026-12-06', 7)).toBe('2026-12-06'); // Sunday
  });

  it('pays loaders days × accepted rate, minus advances with interest, once', () => {
    const { b } = setup();
    const ben = addLoader(b, 'Ben');
    // Ben owes ₱1,000 at 2% a month, due in 30 days: ₱1,020.
    signAdvance(b, 'worker', ben, 1_000_00, '2026-12-31', 'pay', t(1), { interestType: 'month', interestRateBp: 200 });
    for (const d of [1, 2, 3]) {
      b.run(SITE, 'time_log', { workerId: ben, type: 'in' }, t(d, 2));
      b.run(SITE, 'time_log', { workerId: ben, type: 'out' }, t(d, 9));
    }
    const week = '2026-11-30';
    const row = paySheet(b.state, week, t(4)).find((r) => r.worker.id === ben)!;
    expect(row).toMatchObject({ earnedCents: 1_500_00, paidCents: 0, dueCents: 1_500_00, advanceOwedCents: 1_020_00, advanceDeductCents: 1_020_00, netCents: 480_00 });
    expect(row.days).toHaveLength(3);

    expect(b.tryRun(OWNER, 'pay_week', { workerId: ben, weekStart: '2026-12-01' }, t(4))).toMatchObject({ ok: false, error: 'bad_input' });
    expect(b.tryRun(OWNER, 'pay_week', { workerId: ben, weekStart: '2026-12-07' }, t(4))).toMatchObject({ ok: false, error: 'bad_input' });
    const cash = b.state.money_entry.length;
    const slip = b.run(MANAGER, 'pay_week', { workerId: ben, weekStart: week }, t(4));
    expect(b.state.payslip.find((p) => p.id === slip)).toMatchObject({ days: 3, grossCents: 1_500_00, advanceCents: 1_020_00, netCents: 480_00, weekEnd: '2026-12-06' });
    expect(b.state.money_entry.length).toBe(cash + 1);
    expect(b.state.money_entry.find((e) => e.linkId === slip)).toMatchObject({ category: 'worker_pay', amountCents: 480_00, fromHolder: MANAGER.userId });
    expect(advanceBalances(b.state, t(4)).find((x) => x.advance.partyId === ben)!.balanceCents).toBe(0);
    expect(monthProfit(b.state, '2026-12')).toMatchObject({ loaderPayCents: 1_500_00, interestCents: 20_00 });
    expect(b.tryRun(OWNER, 'pay_week', { workerId: ben, weekStart: week }, t(4))).toMatchObject({ ok: false, error: 'nothing_due' });
    expect(failing(b)).toEqual([]);

    // Paid days cannot be changed; a later day that week is paid on its own.
    const firstIn = b.state.time_log.find((l) => l.workerId === ben)!;
    expect(b.tryRun(OWNER, 'void', { target: 'time_log', targetId: firstIn.id, reason: 'x' }, t(4))).toMatchObject({ ok: false, error: 'week_paid' });
    expect(b.tryRun(MANAGER, 'fix_time', { workerId: ben, type: 'lunch', date: '2026-12-02', time: '12:00', note: 'x' }, t(4))).toMatchObject({ ok: false, error: 'week_paid' });
    b.run(SITE, 'time_log', { workerId: ben, type: 'in' }, t(5, 0));
    const again = paySheet(b.state, week, t(6)).find((r) => r.worker.id === ben)!;
    expect(again).toMatchObject({ earnedCents: 2_000_00, paidCents: 1_500_00, dueCents: 500_00, advanceDeductCents: 0, netCents: 500_00 });
    b.run(OWNER, 'pay_week', { workerId: ben, weekStart: week }, t(6));
    expect(workerPay(b.state, t(6)).find((w) => w.worker.id === ben)!.dueCents).toBe(0);
    expect(failing(b)).toEqual([]);
  });

  it('can take less off for an advance, and a voided payslip puts everything back', () => {
    const { b } = setup();
    const ben = addLoader(b, 'Ben');
    signAdvance(b, 'worker', ben, 300_00, '2026-12-31', 'pay', t(1));
    b.run(SITE, 'time_log', { workerId: ben, type: 'in' }, t(2));
    const slip = b.run(OWNER, 'pay_week', { workerId: ben, weekStart: '2026-11-30', advanceDeductCents: 100_00 }, t(3));
    expect(b.state.payslip.find((p) => p.id === slip)).toMatchObject({ grossCents: 500_00, advanceCents: 100_00, netCents: 400_00 });
    expect(advanceBalances(b.state, t(3))[0]!.balanceCents).toBe(200_00);
    const cashBefore = b.state.money_entry.filter((e) => !e.voidedAt).length;
    b.run(OWNER, 'void', { target: 'payslip', targetId: slip, reason: 'paid the wrong person' }, t(3, 2));
    expect(b.state.money_entry.filter((e) => !e.voidedAt).length).toBe(cashBefore - 1);
    expect(advanceBalances(b.state, t(3))[0]!.balanceCents).toBe(300_00);
    expect(paySheet(b.state, '2026-11-30', t(3)).find((r) => r.worker.id === ben)!.dueCents).toBe(500_00);
    // The payment on its own cannot be voided; the payslip is.
    const entry = b.state.money_entry.find((e) => e.linkId === slip)!;
    expect(b.tryRun(OWNER, 'void', { target: 'money_entry', targetId: entry.id, reason: 'x' }, t(3))).toMatchObject({ ok: false });
    expect(failing(b)).toEqual([]);
  });

  it('pays haulers 20 centavos a kilo on the week\'s pickups only', () => {
    const { b, pedro } = setup();
    const juan = b.run(OWNER, 'add_worker', { name: 'Juan', kind: 'hauler' }, DAY1);
    b.run(OWNER, 'accept_rate', { rateId: b.state.worker_rate.find((r) => r.workerId === juan)!.id, signature: SIG }, DAY1);
    b.run(OWNER, 'set_farmer_price', { farmerId: pedro, mode: 'pickup', centsPerKg: 43_00 }, DAY1);
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000001', farmerId: pedro, mode: 'pickup', grossKg: 1000, moisturePct: 6, priceCentsPerKg: 43_00, haulerId: juan }, t(2));
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000002', farmerId: pedro, mode: 'pickup', grossKg: 500, moisturePct: 6, priceCentsPerKg: 43_00, haulerId: juan }, t(8)); // next week
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000003', farmerId: pedro, mode: 'delivered', grossKg: 800, moisturePct: 6, priceCentsPerKg: 45_00 }, t(3));
    const row = paySheet(b.state, '2026-11-30', t(9)).find((r) => r.worker.id === juan)!;
    expect(row).toMatchObject({ hauledG: 1_000_000, pickups: 1, earnedCents: 200_00, dueCents: 200_00, netCents: 200_00 });
    b.run(OWNER, 'pay_week', { workerId: juan, weekStart: '2026-11-30' }, t(9));
    expect(paySheet(b.state, '2026-12-07', t(9)).find((r) => r.worker.id === juan)!.dueCents).toBe(100_00);
    expect(failing(b)).toEqual([]);
  });
});

describe('my record on the tablet', () => {
  it('shows days worked this pay period, pay so far, advance owed and the rate', () => {
    const { b, pedro } = setup();
    const ben = addLoader(b, 'Ben');
    signAdvance(b, 'worker', ben, 200_00, '2026-12-31', 'cash', t(1));
    b.run(SITE, 'time_log', { workerId: ben, type: 'in' }, t(1, 2)); // Dec 1 is a Tuesday: same week as Dec 2
    b.run(SITE, 'time_log', { workerId: ben, type: 'in' }, t(2, 0));
    b.run(SITE, 'time_log', { workerId: ben, type: 'in' }, t(7, 0)); // next week
    expect(myRecord(b.state, ben, t(2, 5))).toMatchObject({ weekStart: '2026-11-30', weekEnd: '2026-12-06', daysWorked: 2, earnedCents: 1_000_00, advanceOwedCents: 200_00, rateCents: 500_00 });
    expect(myRecord(b.state, ben, t(7, 5))).toMatchObject({ weekStart: '2026-12-07', daysWorked: 1, earnedCents: 500_00 });
    void pedro;
  });
});
