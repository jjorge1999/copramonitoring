import { describe, expect, it } from 'vitest';
import { activeFarmers, activeWorkers, farmerRemoveBlock, workerPay, workerRemoveBlock, type Actor } from '../src/index';
import { Books, MANAGER, OWNER, SIG, SITE } from './helpers';

const t = (day: number, hour = 1) => `2026-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00.000Z`;
const SALT = 'c2FsdHNhbHRzYWx0c2FsdA';
const HASH = 'aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g';

function setup() {
  const b = new Books();
  b.run(OWNER, 'cash_in', { category: 'capital_in', amountCents: 200_000_00 }, t(1));
  b.run(OWNER, 'set_buy_price', { centsPerKg: 45_00 }, t(1));
  b.run(OWNER, 'set_setting', { key: 'default_daily_cents', value: 500_00 }, t(1));
  const pedro = b.run(OWNER, 'add_farmer', { name: 'Pedro Santos' }, t(1));
  return { b, pedro };
}

function addLoader(b: Books, name: string, staff: Actor = MANAGER): string {
  if (!b.state.pin.some((p) => p.id === staff.userId)) b.run(staff, 'set_pin', { kind: 'staff', salt: SALT, hash: HASH }, t(1));
  const id = b.run(SITE, 'add_worker', { staffId: staff.userId, name, kind: 'loader' }, t(1));
  b.run(SITE, 'set_pin', { kind: 'loader', staffId: staff.userId, workerId: id, salt: SALT, hash: HASH }, t(1));
  const rate = b.state.worker_rate.find((r) => r.workerId === id && r.status === 'offered')!;
  b.run(SITE, 'accept_rate', { rateId: rate.id, signature: SIG }, t(1));
  return id;
}

describe('removing a farmer', () => {
  it('takes a farmer off the lists, keeps every ticket, and can bring them back', () => {
    const { b, pedro } = setup();
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000001', farmerId: pedro, grossKg: 100, moisturePct: 6, priceCentsPerKg: 45_00 }, t(2));
    b.run(OWNER, 'remove_farmer', { farmerId: pedro }, t(3));
    expect(activeFarmers(b.state)).toHaveLength(0);
    // The farmer and the ticket stay in the books.
    expect(b.state.farmer[0]).toMatchObject({ id: pedro, removedAt: t(3), removedBy: OWNER.userId });
    expect(b.state.purchase).toHaveLength(1);
    // No new tickets or advances for a removed farmer.
    expect(b.tryRun(OWNER, 'purchase', { ticketNo: 'A1-000002', farmerId: pedro, grossKg: 10, moisturePct: 6, priceCentsPerKg: 45_00 }, t(4))).toMatchObject({ ok: false, error: 'removed' });
    expect(b.tryRun(OWNER, 'advance_create', { partyType: 'farmer', partyId: pedro, amountCents: 100_00, dueDate: '2026-12-20', repayment: 'cash' }, t(4))).toMatchObject({ ok: false, error: 'removed' });
    expect(b.tryRun(OWNER, 'remove_farmer', { farmerId: pedro }, t(4))).toMatchObject({ ok: false, error: 'wrong_state' });
    b.run(OWNER, 'restore_farmer', { farmerId: pedro }, t(5));
    expect(activeFarmers(b.state)).toHaveLength(1);
    b.run(OWNER, 'purchase', { ticketNo: 'A1-000002', farmerId: pedro, grossKg: 10, moisturePct: 6, priceCentsPerKg: 45_00 }, t(5));
  });

  it('still takes a ticket written on a phone before the farmer was removed', () => {
    const { b, pedro } = setup();
    b.run(OWNER, 'remove_farmer', { farmerId: pedro }, t(3, 5));
    b.run(MANAGER, 'purchase', { ticketNo: 'M1-000001', farmerId: pedro, grossKg: 10, moisturePct: 6, priceCentsPerKg: 45_00 }, t(3, 2));
    expect(b.state.purchase).toHaveLength(1);
  });

  it('is for owners only, and waits until any advance is settled', () => {
    const { b, pedro } = setup();
    expect(b.tryRun(MANAGER, 'remove_farmer', { farmerId: pedro }, t(2))).toMatchObject({ ok: false, error: 'not_allowed' });
    // The manager asks for an advance: it is open until decided.
    b.run(MANAGER, 'advance_create', { partyType: 'farmer', partyId: pedro, amountCents: 1_000_00, dueDate: '2026-12-20', repayment: 'cash' }, t(2));
    expect(farmerRemoveBlock(b.state, pedro, t(2))).toBe('has_advance');
    expect(b.tryRun(OWNER, 'remove_farmer', { farmerId: pedro }, t(2))).toMatchObject({ ok: false, error: 'has_advance' });
    const adv = b.state.advance[0]!.id;
    b.run(OWNER, 'decide_request', { requestId: b.state.request.find((r) => r.refId === adv)!.id, approve: true }, t(2));
    b.run(OWNER, 'advance_sign', { advanceId: adv, termsText: 'Total due ₱1,000.00', borrowerSignature: SIG, ownerSignature: SIG }, t(2));
    expect(b.tryRun(OWNER, 'remove_farmer', { farmerId: pedro }, t(3))).toMatchObject({ ok: false, error: 'has_advance' });
    b.run(OWNER, 'advance_repay_cash', { advanceId: adv, amountCents: 1_000_00 }, t(4));
    expect(farmerRemoveBlock(b.state, pedro, t(4))).toBeNull();
    b.run(OWNER, 'remove_farmer', { farmerId: pedro }, t(4));
  });
});

describe('removing a worker', () => {
  it("waits until the loader is paid and off the site, then takes them off the tablet; pay history stays", () => {
    const { b } = setup();
    const ben = addLoader(b, 'Ben');
    b.run(SITE, 'time_log', { workerId: ben, type: 'in' }, t(2, 0));
    expect(workerRemoveBlock(b.state, ben, t(2, 2))).toBe('on_site');
    b.run(SITE, 'time_log', { workerId: ben, type: 'out' }, t(2, 9));
    expect(b.tryRun(MANAGER, 'remove_worker', { workerId: ben }, t(2, 10))).toMatchObject({ ok: false, error: 'pay_owed' });
    b.run(OWNER, 'pay_week', { workerId: ben, weekStart: '2026-11-30' }, t(2, 10));
    // The manager adds loaders, so the manager can remove them too.
    b.run(MANAGER, 'remove_worker', { workerId: ben }, t(2, 11));
    expect(activeWorkers(b.state)).toHaveLength(0);
    expect(b.state.time_log).toHaveLength(2);
    expect(b.state.payslip).toHaveLength(1);
    expect(workerPay(b.state, t(2, 11)).find((w) => w.worker.id === ben)?.earnedCents).toBe(500_00);
    expect(b.tryRun(SITE, 'time_log', { workerId: ben, type: 'in' }, t(3))).toMatchObject({ ok: false, error: 'removed' });
    b.run(OWNER, 'restore_worker', { workerId: ben }, t(4));
    b.run(SITE, 'time_log', { workerId: ben, type: 'in' }, t(4, 2));
  });

  it('can remove a loader who never worked', () => {
    const { b } = setup();
    const ben = addLoader(b, 'Ben');
    expect(workerRemoveBlock(b.state, ben, t(1, 2))).toBeNull();
    b.run(OWNER, 'remove_worker', { workerId: ben }, t(1, 3));
    expect(b.state.worker[0]).toMatchObject({ removedAt: t(1, 3), removedBy: OWNER.userId });
  });

  it("lets the manager fix a removed loader's time from before the remove, not after", () => {
    const { b } = setup();
    const ben = addLoader(b, 'Ben');
    b.run(OWNER, 'remove_worker', { workerId: ben }, t(1, 3)); // 11:00 Manila
    const fix = (time: string) => b.tryRun(MANAGER, 'fix_time', { workerId: ben, type: 'in', date: '2026-12-01', time, note: 'forgot' }, t(2));
    expect(fix('10:00').ok).toBe(true);
    expect(fix('12:00')).toMatchObject({ ok: false, error: 'removed' });
  });

  it('is not for the site tablet', () => {
    const { b } = setup();
    const ben = addLoader(b, 'Ben');
    expect(b.tryRun(SITE, 'remove_worker', { workerId: ben }, t(2))).toMatchObject({ ok: false, error: 'not_allowed' });
  });
});
