import { beforeEach, describe, expect, it } from 'vitest';
import { COLUMNS, alerts, manilaDate, runChecks, setting, toSnake, weekStartFor, weeklySummary, type State, type TableName } from '@copra/core';
import worker, { type Env } from '../src/index.ts';
import { D1Shim } from './d1-shim.ts';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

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

async function person(name: string, role: 'owner' | 'manager' | 'site') {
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

describe('phase 2 migration', () => {
  it('lets the site tablet be a user, keeping existing people and phones', () => {
    const raw = new DatabaseSync(':memory:');
    raw.exec('PRAGMA foreign_keys = ON');
    const dir = join(import.meta.dirname, '..', 'migrations');
    const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    for (const f of files.filter((f) => f < '0003')) raw.exec(readFileSync(join(dir, f), 'utf8'));
    raw.exec("INSERT INTO app_user (id, name, role, created_at) VALUES ('u1', 'Nanay', 'owner', '2026-12-01')");
    raw.exec("INSERT INTO device (id, user_id, code, token_hash, created_at) VALUES ('d1', 'u1', 'D1', 'h', '2026-12-01')");
    raw.exec("INSERT INTO farmer (id, name, created_by, created_at) VALUES ('f1', 'Pedro', 'u1', '2026-12-01')");
    raw.exec("INSERT INTO advance (id, party_type, party_id, amount_cents, due_date, repayment, status, requested_by, requested_at, created_at) VALUES ('a1', 'farmer', 'f1', 100, '2027-01-01', 'cash', 'active', 'u1', '2026-12-01', '2026-12-01')");
    // D1 runs each migration in a transaction; deferred foreign keys are checked at the end.
    raw.exec('BEGIN');
    for (const f of files.filter((f) => f >= '0003')) raw.exec(readFileSync(join(dir, f), 'utf8'));
    raw.exec('COMMIT');
    expect(raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(raw.prepare('SELECT d.code, u.name FROM device d JOIN app_user u ON u.id = d.user_id').all()).toEqual([{ code: 'D1', name: 'Nanay' }]);
    raw.exec("INSERT INTO app_user (id, name, role, created_at) VALUES ('u2', 'Site tablet', 'site', '2026-12-28')");
    expect(raw.prepare("SELECT interest_type, interest_cents FROM advance WHERE id = 'a1'").get()).toEqual({ interest_type: 'none', interest_cents: 0 });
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

  it('lets a phone sign itself out, so another person can set it up', async () => {
    await person('Nanay', 'owner');
    const mgr = await person('Manager', 'manager');
    expect((await call('POST', '/api/sign-out')).status).toBe(401);
    expect((await call('POST', '/api/sign-out', { token: mgr.token })).data).toEqual({ ok: true });
    expect((await call('GET', '/api/state', { token: mgr.token })).status).toBe(401);
    const list = await call('GET', '/api/admin/users', { admin: true });
    expect(list.data.devices.find((d: any) => d.user_id === mgr.id).revoked_at).toBeTruthy();
    // The person stays; only that phone is signed out.
    expect(list.data.users.find((u: any) => u.id === mgr.id).disabled_at).toBeNull();
  });

  it('answers the app origin for CORS and no other', async () => {
    const ok = await worker.fetch(new Request('https://api.test/api/health', { headers: { origin: 'https://copra.example' } }), env);
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://copra.example');
    const no = await worker.fetch(new Request('https://api.test/api/health', { headers: { origin: 'https://evil.example' } }), env);
    expect(no.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('staying signed in on the setup screen', () => {
  const withSession = (method: string, path: string, token: string, body?: unknown) =>
    worker.fetch(
      new Request(`https://api.test${path}`, { method, headers: { 'content-type': 'application/json', 'x-admin-session': token }, body: body ? JSON.stringify(body) : undefined }),
      env,
    );

  it('trades the admin key for a 30-day session that works in its place', async () => {
    expect((await call('POST', '/api/admin/session')).status).toBe(401);
    const s = await call('POST', '/api/admin/session', { admin: true });
    expect(s.status).toBe(200);
    const days = (Date.parse(s.data.expiresAt) - Date.now()) / 86400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
    const list = await withSession('GET', '/api/admin/users', s.data.token);
    expect(list.status).toBe(200);
    const add = await withSession('POST', '/api/admin/users', s.data.token, { name: 'Nanay', role: 'owner' });
    expect(add.status).toBe(200);
    // Only a hash of the token is stored.
    const rows = db.db.prepare('SELECT token_hash FROM admin_session').all() as { token_hash: string }[];
    expect(rows[0]!.token_hash).not.toBe(s.data.token);
  });

  it('makes a network wait after 20 wrong admin keys or sessions in an hour, even with the right key', async () => {
    const wrong = (ip: string) =>
      worker.fetch(new Request('https://api.test/api/admin/users', { headers: { 'x-admin-key': 'not-the-key-0000000000', 'cf-connecting-ip': ip } }), env);
    for (let i = 0; i < 20; i++) expect((await wrong('6.6.6.6')).status).toBe(401);
    expect((await wrong('6.6.6.6')).status).toBe(429);
    expect((await call('GET', '/api/admin/users', { admin: true, ip: '6.6.6.6' })).status).toBe(429);
    expect((await call('POST', '/api/admin/session', { admin: true, ip: '6.6.6.6' })).status).toBe(429);
    // Another network, and the right key, still work.
    expect((await call('GET', '/api/admin/users', { admin: true, ip: '7.7.7.7' })).status).toBe(200);
  });

  it('builds every query from fixed names, with typed-in values only as bound parameters', () => {
    const src = readFileSync(join(import.meta.dirname, '../src/index.ts'), 'utf8') + readFileSync(join(import.meta.dirname, '../src/db.ts'), 'utf8');
    // Every \`...\${...}\` inside prepare() must use only fixed table and column names.
    const built = [...src.matchAll(/prepare\(\s*`([^`]*)`/g)].map((m) => m[1]!).filter((q) => q.includes('${'));
    for (const q of built) {
      for (const [, expr] of q.matchAll(/\$\{([^}]*)\}/g)) {
        expect(expr, q).toMatch(/^(t|ch\.table|cols[^]*|sets[^]*|conflict|key|toSnake\(f\)|c)$/);
      }
    }
    expect(built.length).toBeGreaterThan(0);
  });

  it('refuses a made-up, signed-out, expired or old-key session', async () => {
    expect((await withSession('GET', '/api/admin/users', 'x'.repeat(43))).status).toBe(401);
    const s = await call('POST', '/api/admin/session', { admin: true });
    await withSession('POST', '/api/admin/session/end', s.data.token);
    expect((await withSession('GET', '/api/admin/users', s.data.token)).status).toBe(401);

    const old = await call('POST', '/api/admin/session', { admin: true });
    db.db.prepare("UPDATE admin_session SET expires_at = '2020-01-01T00:00:00Z' WHERE revoked_at IS NULL").run();
    expect((await withSession('GET', '/api/admin/users', old.data.token)).status).toBe(401);

    const live = await call('POST', '/api/admin/session', { admin: true });
    expect((await withSession('GET', '/api/admin/users', live.data.token)).status).toBe(200);
    env = { ...env, ADMIN_KEY: 'a-brand-new-admin-key-987654' };
    expect((await withSession('GET', '/api/admin/users', live.data.token)).status).toBe(401);
  });
});

describe('editing and removing people', () => {
  it('renames a person and moves them between owner and manager', async () => {
    const nanay = await person('Nanay', 'owner');
    await person('Tatay', 'owner');
    const mgr = await person('Manager', 'manager');
    const r = await call('POST', `/api/admin/users/${mgr.id}`, { admin: true, body: { name: '  Kuya Ben  ', role: 'owner' } });
    expect(r).toMatchObject({ status: 200, data: { name: 'Kuya Ben', role: 'owner' } });
    const back = await call('POST', `/api/admin/users/${nanay.id}`, { admin: true, body: { role: 'manager' } });
    expect(back.data).toMatchObject({ name: 'Nanay', role: 'manager' });
    // The change applies to the phone at once.
    expect((await call('GET', '/api/state', { token: mgr.token })).data.me).toMatchObject({ name: 'Kuya Ben', role: 'owner' });
    const list = await call('GET', '/api/admin/users', { admin: true });
    expect(list.data.users.find((u: any) => u.id === mgr.id)).toMatchObject({ name: 'Kuya Ben', role: 'owner' });
  });

  it('needs the admin key, a name and a known role, and keeps the site tablet a tablet', async () => {
    const nanay = await person('Nanay', 'owner');
    const site = await person('Site tablet', 'site');
    expect((await call('POST', `/api/admin/users/${nanay.id}`, { body: { name: 'X' } })).status).toBe(401);
    expect((await call('POST', `/api/admin/users/${nanay.id}`, { admin: true, body: { name: '   ' } })).status).toBe(400);
    expect((await call('POST', `/api/admin/users/${nanay.id}`, { admin: true, body: { role: 'boss' } })).status).toBe(400);
    expect((await call('POST', `/api/admin/users/${site.id}`, { admin: true, body: { role: 'owner' } })).status).toBe(400);
    expect((await call('POST', `/api/admin/users/${site.id}`, { admin: true, body: { name: 'Bodega tablet' } })).data.name).toBe('Bodega tablet');
    expect((await call('POST', '/api/admin/users/nobody', { admin: true, body: { name: 'X' } })).status).toBe(404);
  });

  it('never leaves the business without an owner', async () => {
    const nanay = await person('Nanay', 'owner');
    expect(await call('POST', `/api/admin/users/${nanay.id}`, { admin: true, body: { role: 'manager' } })).toMatchObject({ status: 409, data: { error: 'last_owner' } });
    expect(await call('POST', `/api/admin/users/${nanay.id}/remove`, { admin: true })).toMatchObject({ status: 409, data: { error: 'last_owner' } });
  });

  it('deletes outright a person with no records, with their phone and setup codes', async () => {
    await person('Nanay', 'owner');
    const extra = await person('Pinsan', 'manager');
    await call('POST', '/api/admin/enroll-codes', { admin: true, body: { userId: extra.id } });
    expect((await call('GET', `/api/admin/users/${extra.id}/records`, { admin: true })).data.records).toBe(0);
    const r = await call('POST', `/api/admin/users/${extra.id}/remove`, { admin: true });
    expect(r.data).toEqual({ removed: 'deleted', records: 0 });
    const list = await call('GET', '/api/admin/users', { admin: true });
    expect(list.data.users.map((u: any) => u.name)).toEqual(['Nanay']);
    expect(list.data.devices.every((d: any) => d.user_id !== extra.id)).toBe(true);
    expect((await call('GET', '/api/state', { token: extra.token })).status).toBe(401);
  });

  it('keeps a person with records for the books, shuts out their phone and their codes, and can bring them back', async () => {
    const nanay = await person('Nanay', 'owner');
    const mgr = await person('Manager', 'manager');
    await call('POST', '/api/commands', {
      token: nanay.token,
      body: { commands: [cmd('cash_in', { category: 'capital_in', amountCents: 10_000_00 }), cmd('cash_out', { category: 'give_cash', amountCents: 2_000_00, toHolder: mgr.id })] },
    });
    const code = await call('POST', '/api/admin/enroll-codes', { admin: true, body: { userId: mgr.id } });
    const before = await call('GET', '/api/state', { token: nanay.token });
    const records = (await call('GET', `/api/admin/users/${mgr.id}/records`, { admin: true })).data.records;
    expect(records).toBeGreaterThan(0);

    const r = await call('POST', `/api/admin/users/${mgr.id}/remove`, { admin: true });
    expect(r.data).toEqual({ removed: 'kept_for_records', records });
    expect((await call('GET', '/api/state', { token: mgr.token })).status).toBe(401);
    expect((await call('POST', '/api/enroll', { body: { code: code.data.code } })).status).toBe(400);
    expect((await call('POST', '/api/admin/enroll-codes', { admin: true, body: { userId: mgr.id } })).status).toBe(404);

    // The books still name them and add up the same.
    const after = await call('GET', '/api/state', { token: nanay.token });
    const gone = after.data.state.app_user.find((u: any) => u.id === mgr.id);
    expect(gone).toMatchObject({ name: 'Manager' });
    expect(gone.disabledAt).toBeTruthy();
    expect(after.data.state.money_entry).toEqual(before.data.state.money_entry);
    const list = await call('GET', '/api/admin/users', { admin: true });
    expect(list.data.devices.find((d: any) => d.user_id === mgr.id).revoked_at).toBeTruthy();

    await call('POST', `/api/admin/users/${mgr.id}/restore`, { admin: true });
    const again = await call('POST', '/api/admin/enroll-codes', { admin: true, body: { userId: mgr.id } });
    expect((await call('POST', '/api/enroll', { body: { code: again.data.code } })).status).toBe(200);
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

  it("lets the manager take the farmer's signature after an owner approves, and seals it", async () => {
    const nanay = await person('Nanay', 'owner');
    const mgr = await person('Manager', 'manager');
    const farmer = cmd('add_farmer', { name: 'Pedro Santos' });
    await call('POST', '/api/commands', { token: nanay.token, body: { commands: [cmd('cash_in', { category: 'capital_in', amountCents: 10_000_00 }), farmer, cmd('cash_out', { category: 'give_cash', amountCents: 5_000_00, toHolder: mgr.id })] } });
    const adv = cmd('advance_create', { partyType: 'farmer', partyId: farmer.id, amountCents: 1_000_00, dueDate: '2099-01-31', repayment: 'sales' });
    await call('POST', '/api/commands', { token: mgr.token, body: { commands: [adv] } });
    const s1 = (await call('GET', '/api/state', { token: nanay.token })).data.state;
    await call('POST', '/api/commands', { token: nanay.token, body: { commands: [cmd('decide_request', { requestId: s1.request[0].id, approve: true })] } });
    const r = await call('POST', '/api/commands', { token: mgr.token, body: { commands: [cmd('advance_sign', { advanceId: adv.id, termsText: 'Pedro Santos borrows ₱1,000.00. Handed over by Manager.', borrowerSignature: SIG })] } });
    expect(r.data.results[0]).toMatchObject({ ok: true });
    const a = (await call('GET', '/api/state', { token: nanay.token })).data.state.advance[0];
    expect(a).toMatchObject({ status: 'active', givenBy: mgr.id, ownerSignature: null, decidedBy: nanay.id });
    expect(a.docHash).toMatch(/^[0-9a-f]{64}$/);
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

  it('lets only an owner erase an entry: it leaves the database, with a reason in the deletion log', async () => {
    const nanay = await person('Nanay', 'owner');
    const mgr = await person('Manager', 'manager');
    const site = await person('Site', 'site');
    const farmer = cmd('add_farmer', { name: 'Pedro Santos' });
    const buyer = cmd('add_buyer', { name: 'Mill A' });
    await call('POST', '/api/commands', { token: nanay.token, body: { commands: [cmd('cash_in', { category: 'capital_in', amountCents: 100_000_00 }), cmd('set_buy_price', { centsPerKg: 45_00 }), farmer, buyer] } });
    const buy = cmd('purchase', { ticketNo: `${nanay.deviceCode}-000001`, farmerId: farmer.id, grossKg: 1000, moisturePct: 6, priceCentsPerKg: 45_00 });
    const load = cmd('delivery_load', { ticketNo: `${nanay.deviceCode}-000002`, buyerId: buyer.id, loadedKg: 1000, haulingCents: 2_000_00 });
    const supplies = cmd('cash_out', { category: 'supplies', amountCents: 300_00 });
    await call('POST', '/api/commands', { token: nanay.token, body: { commands: [buy, load, supplies] } });
    const before = (await call('GET', '/api/state', { token: nanay.token })).data.state as State;
    const trucking = before.money_entry.find((e) => e.category === 'hauling')!;
    const targets: [string, string][] = [
      ['purchase', buy.id],
      ['delivery', load.id],
      ['money_entry', supplies.id],
      ['money_entry', trucking.id],
      ['advance', 'none'],
      ['payslip', 'none'],
      ['pay_adjustment', 'none'],
    ];
    // The manager and the site tablet are refused for every kind, by the server.
    for (const [target, targetId] of targets) {
      for (const who of [mgr, site]) {
        const r = await call('POST', '/api/commands', { token: who.token, body: { commands: [cmd('erase', { target, targetId, reason: 'x' })] } });
        expect(r.data.results[0], `${target}`).toMatchObject({ ok: false, error: 'not_allowed' });
      }
    }
    // No reason, no delete.
    const noWhy = await call('POST', '/api/commands', { token: nanay.token, body: { commands: [cmd('erase', { target: 'money_entry', targetId: supplies.id })] } });
    expect(noWhy.data.results[0]).toMatchObject({ ok: false, error: 'bad_input' });
    const r = await call('POST', '/api/commands', {
      token: nanay.token,
      body: { commands: [cmd('erase', { target: 'money_entry', targetId: supplies.id, reason: 'Typed twice' }), cmd('erase', { target: 'delivery', targetId: load.id, reason: 'Wrong buyer' }), cmd('erase', { target: 'purchase', targetId: buy.id, reason: 'Not ours' })] },
    });
    expect(r.data.results.map((x: any) => x.ok)).toEqual([true, true, true]);
    const raw = (sql: string, ...args: unknown[]) => db.db.prepare(sql).all(...(args as never[])) as any[];
    expect(raw('SELECT id FROM purchase')).toEqual([]);
    expect(raw('SELECT id FROM delivery')).toEqual([]);
    expect(raw("SELECT id FROM money_entry WHERE category <> 'capital_in'")).toEqual([]);
    expect(raw('SELECT payload FROM command_log WHERE id = ?', buy.id)).toEqual([{ payload: '{}' }]);
    expect(raw('SELECT table_name, reason FROM deletion_log ORDER BY deleted_at, id').map((x) => x.reason).sort()).toEqual(['Not ours', 'Typed twice', 'Wrong buyer']);
    // Owners see the log; the manager's phone does not get it.
    expect((await call('GET', '/api/state', { token: nanay.token })).data.state.deletion_log).toHaveLength(3);
    expect((await call('GET', '/api/state', { token: mgr.token })).data.state.deletion_log).toEqual([]);
    const after = (await call('GET', '/api/state', { token: nanay.token })).data.state as State;
    expect(runChecks(after, new Date().toISOString()).filter((c) => !c.ok && c.level === 'error')).toEqual([]);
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

describe('removing a farmer or a worker', () => {
  it('keeps their records and logs who removed and brought them back', async () => {
    const nanay = await person('Nanay', 'owner');
    const mgr = await person('Manager', 'manager');
    const farmer = cmd('add_farmer', { name: 'Pedro Santos' });
    const hauler = cmd('add_worker', { name: 'Rudy', kind: 'hauler', rateCents: 20 });
    const r1 = await call('POST', '/api/commands', { token: nanay.token, body: { commands: [cmd('set_buy_price', { centsPerKg: 45_00 }), farmer, hauler] } });
    expect(r1.data.results.every((r: any) => r.ok)).toBe(true);

    // The manager can't remove a farmer; an owner can.
    const deny = await call('POST', '/api/commands', { token: mgr.token, body: { commands: [cmd('remove_farmer', { farmerId: farmer.id })] } });
    expect(deny.data.results[0]).toMatchObject({ ok: false, error: 'not_allowed' });
    const rm = await call('POST', '/api/commands', {
      token: nanay.token,
      body: { commands: [cmd('remove_farmer', { farmerId: farmer.id })] },
    });
    expect(rm.data.results[0].ok).toBe(true);
    // The manager can remove a worker.
    const rmw = await call('POST', '/api/commands', { token: mgr.token, body: { commands: [cmd('remove_worker', { workerId: hauler.id })] } });
    expect(rmw.data.results[0].ok).toBe(true);
    const back = await call('POST', '/api/commands', { token: nanay.token, body: { commands: [cmd('restore_farmer', { farmerId: farmer.id })] } });
    expect(back.data.results[0].ok).toBe(true);

    const s = (await call('GET', '/api/state', { token: nanay.token })).data.state as State;
    expect(s.farmer[0]).toMatchObject({ id: farmer.id, removedAt: null });
    expect(s.worker[0]).toMatchObject({ id: hauler.id, removedBy: mgr.id });

    const audit = db.db.prepare("SELECT user_id, table_name, record_id, after FROM audit_log WHERE table_name IN ('farmer', 'worker') ORDER BY id").all() as any[];
    expect(audit.map((a) => [a.user_id, a.table_name, a.record_id])).toEqual([
      [nanay.id, 'farmer', farmer.id],
      [mgr.id, 'worker', hauler.id],
      [nanay.id, 'farmer', farmer.id],
    ]);
    expect(JSON.parse(audit[0].after)).toMatchObject({ removedBy: nanay.id });
    expect(JSON.parse(audit[2].after)).toEqual({ removedAt: null, removedBy: null });
  });
});

describe('phase 2: interest, the site tablet and the pay sheet', () => {
  it('runs a loader week from the tablet to the pay sheet, with interest on the advance', async () => {
    const nanay = await person('Nanay', 'owner');
    const mgr = await person('Manager', 'manager');
    const tablet = await person('Site tablet', 'site');
    const salt = 'c2FsdHNhbHRzYWx0c2FsdA';
    const hash = 'aGFzaGhhc2hoYXNoaGFzaGhhc2hoYXNoaGFzaGhhc2g';
    const day = (d: number, h: number) => `2026-12-${String(d).padStart(2, '0')}T${String(h).padStart(2, '0')}:00:00.000Z`;

    await call('POST', '/api/commands', {
      token: nanay.token,
      body: { commands: [cmd('cash_in', { category: 'capital_in', amountCents: 50_000_00 }, day(1, 0)), cmd('set_setting', { key: 'default_daily_cents', value: 500_00 }, day(1, 0))] },
    });
    const pinR = await call('POST', '/api/commands', { token: mgr.token, body: { commands: [cmd('set_pin', { kind: 'staff', salt, hash }, day(1, 0))] } });
    expect(pinR.data.results[0].ok).toBe(true);

    // On the tablet: the manager adds Ben, Ben picks a PIN and accepts the rate, then works two days.
    const add = cmd('add_worker', { staffId: mgr.id, name: 'Ben', kind: 'loader' }, day(1, 1));
    const r1 = await call('POST', '/api/commands', { token: tablet.token, body: { commands: [add, cmd('set_pin', { kind: 'loader', staffId: mgr.id, workerId: add.id, salt, hash }, day(1, 1))] } });
    expect(r1.data.results.map((r: any) => r.ok)).toEqual([true, true]);
    const t1 = (await call('GET', '/api/state', { token: tablet.token })).data;
    expect(t1.me.role).toBe('site');
    const rate = t1.state.worker_rate.find((r: any) => r.workerId === add.id);
    const r2 = await call('POST', '/api/commands', {
      token: tablet.token,
      body: {
        commands: [
          cmd('accept_rate', { rateId: rate.id, signature: SIG }, day(1, 1)),
          cmd('time_log', { workerId: add.id, type: 'in' }, day(1, 2)),
          cmd('time_log', { workerId: add.id, type: 'out' }, day(1, 9)),
          cmd('time_log', { workerId: add.id, type: 'in' }, day(2, 0)),
          cmd('time_log', { workerId: add.id, type: 'out' }, day(2, 9)),
          cmd('cash_in', { category: 'capital_in', amountCents: 1 }, day(2, 9)),
        ],
      },
    });
    expect(r2.data.results.map((r: any) => r.error ?? 'ok')).toEqual(['ok', 'ok', 'ok', 'ok', 'ok', 'not_allowed']);

    // The tablet sees only loader things; phones never see PIN hashes.
    const t2 = (await call('GET', '/api/state', { token: tablet.token })).data.state as State;
    expect(t2.money_entry).toEqual([]);
    expect(t2.purchase).toEqual([]);
    expect(t2.time_log).toHaveLength(4);
    expect(t2.pin.map((p) => p.hash)).toEqual([hash, hash]);
    const o1 = (await call('GET', '/api/state', { token: nanay.token })).data.state as State;
    expect(o1.pin).toEqual([expect.objectContaining({ id: mgr.id, kind: 'staff', salt: '', hash: '' })]);

    // Ben's ₱300 advance at 3% a month to Dec 31 (30 days): ₱309, taken off his pay.
    const adv = cmd('advance_create', { partyType: 'worker', partyId: add.id, amountCents: 300_00, dueDate: '2026-12-31', repayment: 'pay' }, day(1, 3));
    const sign = cmd('advance_sign', { advanceId: adv.id, termsText: 'Ben borrows ₱300.00. Total due ₱309.00.', borrowerSignature: SIG, ownerSignature: SIG, interestType: 'month', interestRateBp: 300 }, day(1, 3));
    const r3 = await call('POST', '/api/commands', { token: nanay.token, body: { commands: [adv, sign] } });
    expect(r3.data.results.map((r: any) => r.error ?? 'ok')).toEqual(['ok', 'ok']);

    const pay = cmd('pay_week', { workerId: add.id, weekStart: '2026-11-30' }, day(3, 1));
    const r4 = await call('POST', '/api/commands', { token: mgr.token, body: { commands: [pay] } });
    expect(r4.data.results[0]).toMatchObject({ ok: true });
    const o2 = (await call('GET', '/api/state', { token: nanay.token })).data.state as State;
    expect(o2.payslip[0]).toMatchObject({ grossCents: 1_000_00, advanceCents: 309_00, netCents: 691_00, days: 2 });
    const signed = o2.advance[0]!;
    expect(signed).toMatchObject({ interestType: 'month', interestRateBp: 300, interestCents: 9_00 });
    expect(signed.docHash).toMatch(/^[0-9a-f]{64}$/);
    expect(runChecks(o2, day(3, 2)).filter((c) => !c.ok && c.level === 'error')).toEqual([]);
    // The tablet's copy of the advance has no signatures or terms.
    const t3 = (await call('GET', '/api/state', { token: tablet.token })).data.state as State;
    expect(t3.advance[0]).toMatchObject({ borrowerSignature: null, termsText: null, interestCents: 9_00 });
  });
});

describe('phase 3: drying, stock counts and statements', () => {
  it('saves a drying batch and a used stock count, and the books still add up', async () => {
    const nanay = await person('Nanay', 'owner');
    const mgr = await person('Manager', 'manager');
    const farmer = cmd('add_farmer', { name: 'Pedro Santos' });
    const r1 = await call('POST', '/api/commands', {
      token: nanay.token,
      body: {
        commands: [
          cmd('cash_in', { category: 'capital_in', amountCents: 100_000_00 }),
          farmer,
          cmd('purchase', { ticketNo: `${nanay.deviceCode}-000001`, farmerId: farmer.id, grossKg: 1000, moisturePct: 12, priceCentsPerKg: 45_00 }),
        ],
      },
    });
    expect(r1.data.results.every((r: any) => r.ok)).toBe(true);
    const start = cmd('drying_start', { inKg: 1000 });
    const r2 = await call('POST', '/api/commands', { token: mgr.token, body: { commands: [start, cmd('drying_done', { batchId: start.id, outKg: 930, moisturePct: 6 })] } });
    expect(r2.data.results.map((r: any) => r.error ?? 'ok')).toEqual(['ok', 'ok']);
    const count = cmd('stock_count', { countedKg: 925 });
    const r3 = await call('POST', '/api/commands', { token: mgr.token, body: { commands: [count, cmd('stock_count_accept', { countId: count.id })] } });
    expect(r3.data.results.map((r: any) => r.error ?? 'ok')).toEqual(['ok', 'not_allowed']);
    const r4 = await call('POST', '/api/commands', { token: nanay.token, body: { commands: [cmd('stock_count_accept', { countId: count.id })] } });
    expect(r4.data.results[0].ok).toBe(true);
    const s = (await call('GET', '/api/state', { token: nanay.token })).data.state as State;
    expect(s.drying[0]).toMatchObject({ inG: 1_000_000, outG: 930_000, inMoistureTenths: 120, outMoistureTenths: 60 });
    expect(s.stock_count[0]).toMatchObject({ countedG: 925_000, systemG: 930_000, acceptedBy: nanay.id });
    expect(runChecks(s, new Date().toISOString()).filter((c) => !c.ok && c.level === 'error')).toEqual([]);
    // The site tablet never receives these.
    const tablet = await person('Site tablet', 'site');
    const t = (await call('GET', '/api/state', { token: tablet.token })).data.state as State;
    expect(t.drying).toEqual([]);
    expect(t.stock_count).toEqual([]);
  });
});

describe('phase 4: weekly summary and alerts', () => {
  it('keeps the new settings and flags a large cost to the owners', async () => {
    const nanay = await person('Nanay', 'owner');
    const mgr = await person('Manager', 'manager');
    const r1 = await call('POST', '/api/commands', {
      token: nanay.token,
      body: {
        commands: [
          cmd('cash_in', { category: 'capital_in', amountCents: 100_000_00 }),
          cmd('set_setting', { key: 'large_expense_cents', value: 2_000_00 }),
          cmd('set_setting', { key: 'cash_count_days', value: 3 }),
          cmd('cash_out', { category: 'give_cash', amountCents: 10_000_00, toHolder: mgr.id }),
        ],
      },
    });
    expect(r1.data.results.map((r: any) => r.error ?? 'ok')).toEqual(['ok', 'ok', 'ok', 'ok']);
    const r2 = await call('POST', '/api/commands', { token: mgr.token, body: { commands: [cmd('cash_out', { category: 'supplies', amountCents: 2_500_00, note: 'sacks' })] } });
    expect(r2.data.results[0].ok).toBe(true);
    const s = (await call('GET', '/api/state', { token: nanay.token })).data.state as State;
    expect(setting(s, 'large_expense_cents')).toBe(2_000_00);
    expect(setting(s, 'cash_count_days')).toBe(3);
    const now = new Date().toISOString();
    expect(alerts(s, now, { id: nanay.id, role: 'owner' }).filter((a) => a.kind === 'large_expense').map((a) => a.amount)).toEqual([2_500_00]);
    const week = weeklySummary(s, weekStartFor(manilaDate(now), setting(s, 'pay_week_start')), now);
    expect(week.expensesByCategory).toEqual([{ category: 'supplies', cents: 2_500_00 }]);
    expect(week.cashEndCents).toBe(97_500_00);
  });
});
