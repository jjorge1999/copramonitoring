import { describe, expect, it } from 'vitest';
import { myRecord, paySheet, suggestedExtra, workDays, type Actor } from '../src/index';
import { Books, MANAGER, OWNER, SIG, SITE } from './helpers';

/** UTC hour; Manila is 8 hours ahead, so hour 0 is 8:00 AM. */
const t = (day: number, hour = 0, min = 0) => `2026-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}:00.000Z`;
const SALT = 'c2FsdHNhbHRzYWx0c2FsdA';
const HASH = 'aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g';
const WEEK = '2026-11-30'; // Monday

function setup() {
  const b = new Books();
  b.run(OWNER, 'set_setting', { key: 'default_daily_cents', value: 500_00 }, t(1));
  b.run(MANAGER, 'set_pin', { kind: 'staff', salt: SALT, hash: HASH }, t(1));
  return b;
}

/** The manager adds a loader on the tablet with a scheme; an owner approves when needed; the loader accepts on the tablet. */
function loader(b: Books, name: string, payType: string, rateCents: number, by: Actor = MANAGER) {
  const id = b.run(by === MANAGER ? SITE : by, 'add_worker', { ...(by === MANAGER ? { staffId: MANAGER.userId } : {}), name, kind: 'loader', payType, rateCents }, t(1));
  const pending = b.state.request.find((r) => r.type === 'worker_rate' && r.status === 'pending');
  if (pending) b.run(OWNER, 'decide_request', { requestId: pending.id, approve: true }, t(1));
  const rate = b.state.worker_rate.find((r) => r.workerId === id && r.status === 'offered')!;
  b.run(SITE, 'accept_rate', { rateId: rate.id, signature: SIG }, t(1));
  return id;
}

function day(b: Books, id: string, d: number, fromHour: number, toHour: number) {
  b.run(SITE, 'time_log', { workerId: id, type: 'in' }, t(d, fromHour));
  b.run(SITE, 'time_log', { workerId: id, type: 'out' }, t(d, toHour));
}

function job(b: Books, d: number, targetKg: number) {
  return b.run(MANAGER, 'loading_job_add', { date: `2026-12-${String(d).padStart(2, '0')}`, description: 'Truck', targetKg }, t(d));
}

describe('loader pay schemes', () => {
  it('pays per day by default, and the manager can offer that without asking', () => {
    const b = setup();
    const id = b.run(SITE, 'add_worker', { staffId: MANAGER.userId, name: 'Ben', kind: 'loader' }, t(1));
    expect(b.state.request).toHaveLength(0);
    expect(b.state.worker_rate.find((r) => r.workerId === id)).toMatchObject({ payType: 'daily', rateCents: 500_00, status: 'offered' });
  });

  it('needs an owner for any other scheme the manager offers, and the loader accepts it on the tablet', () => {
    const b = setup();
    const id = b.run(SITE, 'add_worker', { staffId: MANAGER.userId, name: 'Ben', kind: 'loader', payType: 'per_truck', rateCents: 150_00 }, t(1));
    const rate = b.state.worker_rate.find((r) => r.workerId === id)!;
    expect(rate).toMatchObject({ payType: 'per_truck', status: 'pending' });
    expect(b.tryRun(SITE, 'accept_rate', { rateId: rate.id, signature: SIG }, t(1))).toMatchObject({ ok: false, error: 'wrong_state' });
    b.run(OWNER, 'decide_request', { requestId: b.state.request[0]!.id, approve: true }, t(1));
    b.run(SITE, 'accept_rate', { rateId: rate.id, signature: SIG }, t(1));
    expect(b.state.worker_rate.find((r) => r.id === rate.id)!.status).toBe('accepted');
  });

  it('refuses a scheme that is not a loader scheme, and haulers stay per kilo hauled', () => {
    const b = setup();
    expect(b.tryRun(OWNER, 'add_worker', { name: 'X', kind: 'loader', payType: 'per_kg', rateCents: 20 }, t(1))).toMatchObject({ ok: false, error: 'bad_input' });
    const h = b.run(OWNER, 'add_worker', { name: 'Hauler', kind: 'hauler', payType: 'per_truck', rateCents: 20 }, t(1));
    expect(b.state.worker_rate.find((r) => r.workerId === h)).toMatchObject({ payType: 'per_kg', rateCents: 20 });
  });

  it('half day: a day of 5 hours or less pays half, a longer day pays in full', () => {
    const b = setup();
    const id = loader(b, 'Ana', 'half_day', 600_00);
    day(b, id, 1, 0, 4); // 8 to 12: 4 hours
    day(b, id, 2, 0, 9); // 8 to 5
    const days = workDays(b.state, id, '2026-12-01', '2026-12-02');
    expect(days.map((d) => d.payCents)).toEqual([300_00, 600_00]);
  });

  it('per truck: each truck the loader marked done that day', () => {
    const b = setup();
    const id = loader(b, 'Carlo', 'per_truck', 150_00);
    day(b, id, 2, 0, 9);
    for (const j of [job(b, 2, 5000), job(b, 2, 5000)]) b.run(SITE, 'loading_done', { workerId: id, jobId: j }, t(2, 3));
    const [d] = workDays(b.state, id, '2026-12-02', '2026-12-02');
    expect(d).toMatchObject({ jobs: 2, payCents: 300_00, payType: 'per_truck' });
  });

  it("per kilo loaded: the truck's kilos are shared by the crew who loaded it", () => {
    const b = setup();
    const a = loader(b, 'Dodong', 'per_kg_loaded', 10); // ₱0.10 a kilo
    const c = loader(b, 'Eboy', 'daily', 500_00);
    day(b, a, 2, 0, 9);
    day(b, c, 2, 0, 9);
    const j = job(b, 2, 10_000);
    b.run(SITE, 'loading_done', { workerId: a, jobId: j }, t(2, 3));
    b.run(SITE, 'loading_done', { workerId: c, jobId: j }, t(2, 3));
    const [d] = workDays(b.state, a, '2026-12-02', '2026-12-02');
    expect(d).toMatchObject({ loadedKg: 5000, payCents: 500_00 });
    // The pay sheet works it out with no extra entry.
    const row = paySheet(b.state, WEEK, t(6)).find((r) => r.worker.id === a)!;
    expect(row.earnedCents).toBe(500_00);
  });
});

describe('same-day extra pay', () => {
  it('suggests rate × actual ÷ estimate − rate', () => {
    expect(suggestedExtra(500_00, 8000, 10_000)).toBe(125_00);
    expect(suggestedExtra(500_00, 10_000, 8000)).toBe(0);
    expect(suggestedExtra(500_00, 0, 10_000)).toBe(0);
  });

  it("an owner's extra counts at once, with the reason, on the pay sheet and the loader's record", () => {
    const b = setup();
    const id = loader(b, 'Ben', 'daily', 500_00);
    day(b, id, 2, 0, 9);
    b.run(OWNER, 'pay_adjust', { workerId: id, date: '2026-12-02', amountCents: 125_00, reason: 'Estimated 8 t, loaded 10 t', estimateKg: 8000, actualKg: 10_000 }, t(2, 10));
    expect(b.state.pay_adjustment[0]).toMatchObject({ status: 'approved', decidedBy: OWNER.userId, reason: 'Estimated 8 t, loaded 10 t' });
    expect(paySheet(b.state, WEEK, t(6)).find((r) => r.worker.id === id)!.earnedCents).toBe(625_00);
    const rec = myRecord(b.state, id, t(3));
    expect(rec.earnedCents).toBe(625_00);
    expect(rec.extras).toEqual([{ date: '2026-12-02', amountCents: 125_00, reason: 'Estimated 8 t, loaded 10 t' }]);
  });

  it("the manager's extra waits for an owner, and a declined one is never paid", () => {
    const b = setup();
    const id = loader(b, 'Ben', 'daily', 500_00);
    day(b, id, 2, 0, 9);
    b.run(MANAGER, 'pay_adjust', { workerId: id, date: '2026-12-02', amountCents: 100_00, reason: 'Heavy sacks' }, t(2, 10));
    expect(b.state.pay_adjustment[0]!.status).toBe('pending');
    expect(paySheet(b.state, WEEK, t(6))[0]!.earnedCents).toBe(500_00);
    const req = b.state.request.find((r) => r.type === 'pay_adjust')!;
    b.run(OWNER, 'decide_request', { requestId: req.id, approve: false }, t(2, 11));
    expect(b.state.pay_adjustment[0]!.status).toBe('declined');
    expect(paySheet(b.state, WEEK, t(6))[0]!.earnedCents).toBe(500_00);

    b.run(MANAGER, 'pay_adjust', { workerId: id, date: '2026-12-02', amountCents: 100_00, reason: 'Heavy sacks' }, t(2, 12));
    b.run(OWNER, 'decide_request', { requestId: b.state.request.find((r) => r.type === 'pay_adjust' && r.status === 'pending')!.id, approve: true }, t(2, 13));
    expect(paySheet(b.state, WEEK, t(6))[0]!.earnedCents).toBe(600_00);
  });

  it('needs a reason and a real day, and only the owners or the manager can give it', () => {
    const b = setup();
    const id = loader(b, 'Ben', 'daily', 500_00);
    expect(b.tryRun(OWNER, 'pay_adjust', { workerId: id, date: '2026-12-02', amountCents: 100_00, reason: '' }, t(2))).toMatchObject({ ok: false, error: 'bad_input' });
    expect(b.tryRun(OWNER, 'pay_adjust', { workerId: id, date: '2026-12-09', amountCents: 100_00, reason: 'Big truck' }, t(2))).toMatchObject({ ok: false, error: 'bad_input', detail: 'date' });
    expect(b.tryRun(SITE, 'pay_adjust', { workerId: id, date: '2026-12-02', amountCents: 100_00, reason: 'Big truck' }, t(2))).toMatchObject({ ok: false, error: 'not_allowed' });
  });
});
