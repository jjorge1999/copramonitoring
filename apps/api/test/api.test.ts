import { beforeEach, describe, expect, it } from 'vitest';
import { COLUMNS, runChecks, toSnake, type State, type TableName } from '@copra/core';
import worker, { type Env } from '../src/index.ts';
import { D1Shim } from './d1-shim.ts';

const ADMIN_KEY = 'test-admin-key-0123456789';
const SIG = 'data:image/png;base64,' + 'A'.repeat(200);

let db: D1Shim;
let env: Env;

async function call(method: string, path: string, opts: { body?: unknown; token?: string; admin?: boolean; ip?: string } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'cf-connecting-ip': opts.ip ?? '1.2.3.4' };
  if (opts.token) headers['authorization'] = `Bearer ${opts.token}`;
  if (opts.admin) headers['x-admin-key'] = ADMIN_KEY;
  const res = await worker.fetch(
    new Request(`https://api.test${path}`, { method, headers, body: opts.body ? JSON.stringify(opts.body) : undefined }),
    env,
  );
  return { status: res.status, data: (await res.json()) as any };
}

async function person(name: string, role: 'owner' | 'manager') {
  const u = await call('POST', '/api/admin/users', { admin: true, body: { name, role } });
  const c = await call('POST', '/api/admin/enroll-codes', { admin: true, body: { userId: u.data.id } });
  const e = await call('POST', '/api/enroll', { body: { code: c.data.code, deviceName: `${name}'s phone` } });
  expect(e.status).toBe(200);
  return { id: u.data.id as string, token: e.data.token as string, deviceCode: e.data.deviceCode as string };
}

let n = 0;
function cmd(type: string, payload: Record<string, unknown>, at = new Date().toISOString()) {
  n++;
  return { id: `test-cmd-${String(n).padStart(6, '0')}`, type, at, payload };
}

beforeEach(() => {
  db = new D1Shim();
  env = { DB: db as unknown as D1Database, ADMIN_KEY, ALLOWED_ORIGIN: 'https://copra.example' };
});

describe('migration', () => {
  it('has a column for every field the app syncs', () => {
    for (const [table, cols] of Object.entries(COLUMNS) as [TableName, readonly string[]][]) {
      const info = db.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
      expect(info.map((c) => c.name).sort(), table).toEqual(cols.map(toSnake).sort());
    }
  });
});

describe('setting up phones', () => {
  it('needs the admin key to add people', async () => {
    expect((await call('POST', '/api/admin/users', { body: { name: 'X', role: 'owner' } })).status).toBe(401);
  });

  it('enrolls a phone once with a setup code, and the code cannot be used again', async () => {
    const u = await call('POST', '/api/admin/users', { admin: true, body: { name: 'Nanay', role: 'owner' } });
    const c = await call('POST', '/api/admin/enroll-codes', { admin: true, body: { userId: u.data.id } });
    expect(c.data.code).toMatch(/^\d{8}$/);
    const first = await call('POST', '/api/enroll', { body: { code: c.data.code } });
    expect(first.data.user).toMatchObject({ name: 'Nanay', role: 'owner' });
    expect(first.data.deviceCode).toBe('D1');
    const again = await call('POST', '/api/enroll', { body: { code: c.data.code } });
    expect(again).toMatchObject({ status: 400, data: { error: 'bad_code' } });
  });

  it('stops guessing after 10 tries an hour', async () => {
    for (let i = 0; i < 10; i++) await call('POST', '/api/enroll', { body: { code: '00000000' }, ip: '9.9.9.9' });
    expect((await call('POST', '/api/enroll', { body: { code: '00000000' }, ip: '9.9.9.9' })).status).toBe(429);
  });

  it('shuts out a revoked phone', async () => {
    const nanay = await person('Nanay', 'owner');
    expect((await call('GET', '/api/state', { token: nanay.token })).status).toBe(200);
    const list = await call('GET', '/api/admin/users', { admin: true });
    await call('POST', `/api/admin/devices/${list.data.devices[0].id}/revoke`, { admin: true });
    expect((await call('GET', '/api/state', { token: nanay.token })).status).toBe(401);
  });

  it('answers the app origin for CORS and no other', async () => {
    const ok = await worker.fetch(new Request('https://api.test/api/health', { headers: { origin: 'https://copra.example' } }), env);
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://copra.example');
    const no = await worker.fetch(new Request('https://api.test/api/health', { headers: { origin: 'https://evil.example' } }), env);
    expect(no.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('entries from the app', () => {
  it('saves a day of buying, an advance and a delivery, and the books add up', async () => {
    const nanay = await person('Nanay', 'owner');
    const mgr = await person('Manager', 'manager');
    const farmer = cmd('add_farmer', { name: 'Pedro Santos' });
    const buyer = cmd('add_buyer', { name: 'Mill A' });
    const r1 = await call('POST', '/api/commands', {
      token: nanay.token,
      body: {
        commands: [
          cmd('cash_in', { category: 'capital_in', amountCents: 100_000_00 }),
          cmd('set_buy_price', { centsPerKg: 45_00 }),
          farmer,
          buyer,
          cmd('cash_out', { category: 'give_cash', amountCents: 40_000_00, toHolder: mgr.id }),
        ],
      },
    });
    expect(r1.data.results.every((r: any) => r.ok)).toBe(true);

    // The manager buys; the server works out the amount, whatever the phone says.
    const buy = cmd('purchase', { ticketNo: `${mgr.deviceCode}-000001`, farmerId: farmer.id, grossKg: 412, moisturePct: 12, priceCentsPerKg: 45_00, amountCents: 1 });
    const adv = cmd('advance_create', { partyType: 'farmer', partyId: farmer.id, amountCents: 2_000_00, dueDate: '2099-01-31', repayment: 'sales' });
    const r2 = await call('POST', '/api/commands', { token: mgr.token, body: { commands: [buy, adv] } });
    expect(r2.data.results.map((r: any) => r.ok)).toEqual([true, true]);

    const s1 = (await call('GET', '/api/state', { token: nanay.token })).data;
    expect(s1.state.purchase[0]).toMatchObject({ amountCents: 1_705_680, cashPaidCents: 1_705_680, paidBy: mgr.id });
    expect(s1.state.request).toHaveLength(1);
    expect(s1.me).toMatchObject({ name: 'Nanay', role: 'owner' });

    // The manager cannot approve; the owner approves and signs.
    const deny = await call('POST', '/api/commands', { token: mgr.token, body: { commands: [cmd('decide_request', { requestId: s1.state.request[0].id, approve: true })] } });
    expect(deny.data.results[0]).toMatchObject({ ok: false, error: 'not_allowed' });
    const r3 = await call('POST', '/api/commands', {
      token: nanay.token,
      body: {
        commands: [
          cmd('decide_request', { requestId: s1.state.request[0].id, approve: true }),
          cmd('advance_sign', { advanceId: adv.id, termsText: 'Pedro Santos borrows ₱2,000.00.', borrowerSignature: SIG, ownerSignature: SIG }),
        ],
      },
    });
    expect(r3.data.results.every((r: any) => r.ok)).toBe(true);

    const load = cmd('delivery_load', { ticketNo: `${mgr.deviceCode}-000002`, buyerId: buyer.id, loadedKg: 412, haulingCents: 500_00 });
    const r4 = await call('POST', '/api/commands', { token: mgr.token, body: { commands: [load] } });
    expect(r4.data.results[0].ok).toBe(true);
    const r5 = await call('POST', '/api/commands', {
      token: mgr.token,
      body: { commands: [cmd('delivery_settle', { deliveryId: load.id, buyerGrossKg: 405, buyerMoisturePct: 7, priceCentsPerKg: 52_00, receivedCents: 20_800_00 })] },
    });
    expect(r5.data.results[0].ok).toBe(true);

    const s2 = (await call('GET', '/api/state', { token: nanay.token })).data.state as State;
    const signed = s2.advance[0]!;
    expect(signed.status).toBe('active');
    expect(signed.docHash).toMatch(/^[0-9a-f]{64}$/);
    expect(runChecks(s2, new Date().toISOString()).filter((c) => !c.ok && c.level === 'error')).toEqual([]);

    // Every change to an existing record is in the audit log.
    const audit = db.db.prepare('SELECT table_name FROM audit_log').all() as { table_name: string }[];
    expect(audit.map((a) => a.table_name)).toEqual(expect.arrayContaining(['request', 'advance', 'delivery']));
  });

  it("saves a pickup at the farmer's own price and remembers it", async () => {
    const mgr = await person('Manager', 'manager');
    const farmer = cmd('add_farmer', { name: 'Pedro Santos' });
    const r = await call('POST', '/api/commands', {
      token: mgr.token,
      body: {
        commands: [
          farmer,
          cmd('purchase', { ticketNo: `${mgr.deviceCode}-000001`, farmerId: farmer.id, grossKg: 100, moisturePct: 6, priceCentsPerKg: 43_50, mode: 'pickup', setFarmerPrice: true }),
        ],
      },
    });
    expect(r.data.results.map((x: any) => x.ok)).toEqual([true, true]);
    const s = (await call('GET', '/api/state', { token: mgr.token })).data.state as State;
    expect(s.purchase[0]).toMatchObject({ mode: 'pickup', priceCentsPerKg: 43_50 });
    expect(s.price_change).toEqual([expect.objectContaining({ type: 'buy', farmerId: farmer.id, mode: 'pickup', centsPerKg: 43_50, changedBy: mgr.id })]);
    expect(s.request).toHaveLength(0);
  });

  it('treats a resent command as already done', async () => {
    const nanay = await person('Nanay', 'owner');
    const c = cmd('cash_in', { category: 'capital_in', amountCents: 500_00 });
    await call('POST', '/api/commands', { token: nanay.token, body: { commands: [c] } });
    const again = await call('POST', '/api/commands', { token: nanay.token, body: { commands: [c] } });
    expect(again.data.results[0]).toEqual({ id: c.id, ok: true });
    const s = (await call('GET', '/api/state', { token: nanay.token })).data.state as State;
    expect(s.money_entry).toHaveLength(1);
  });

  it('reports a refused entry and keeps going with the rest', async () => {
    const nanay = await person('Nanay', 'owner');
    const farmer = cmd('add_farmer', { name: 'Maria' });
    const r = await call('POST', '/api/commands', {
      token: nanay.token,
      body: {
        commands: [
          farmer,
          cmd('purchase', { ticketNo: 'D1-000001', farmerId: farmer.id, grossKg: 50, moisturePct: 15, priceCentsPerKg: 45_00 }),
          cmd('purchase', { ticketNo: 'D1-000002', farmerId: farmer.id, grossKg: 50, moisturePct: 6, priceCentsPerKg: 45_00 }),
        ],
      },
    });
    expect(r.data.results.map((x: any) => x.error ?? 'ok')).toEqual(['ok', 'moisture_reject', 'ok']);
  });

  it('refuses requests without a token', async () => {
    expect((await call('GET', '/api/state')).status).toBe(401);
    expect((await call('POST', '/api/commands', { body: { commands: [] } })).status).toBe(401);
  });
});
