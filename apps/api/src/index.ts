/**
 * Copra monitoring API (Cloudflare Worker + D1).
 *
 *   POST /api/enroll                 one-time setup code → device token
 *   GET  /api/state                  the whole book for the app (device token)
 *   POST /api/commands               entries from the app's outbox (device token)
 *   POST /api/sign-out               this phone signs itself out (device token)
 *   /api/admin/session               admin key → 30-day setup-screen session (X-Admin-Session)
 *   /api/admin/...                   Jomz's setup screen (X-Admin-Key or X-Admin-Session): people, phones,
 *                                    edit a person, remove a person (kept for past records
 *                                    when they have any), bring a removed person back
 */
import { applyChanges, applyCommand, COLUMNS, COMMAND_TYPES, toSnake, type Actor, type Change, type CommandEnvelope, type Role, type State } from '@copra/core';
import { auditFor, changeStatement, loadState, stateFor } from './db.ts';
import { canonicalJson, randomDigits, randomToken, sameText, sha256Hex } from './crypto.ts';

export interface Env {
  DB: D1Database;
  ADMIN_KEY?: string;
  ALLOWED_ORIGIN?: string;
}

interface DeviceRow {
  id: string;
  user_id: string;
  code: string;
  role: Role;
  name: string;
  revoked_at: string | null;
  disabled_at: string | null;
}

const ENROLL_CODE_HOURS = 24;
const ENROLL_TRIES_PER_HOUR = 10;
/** Wrong admin keys or setup-screen sessions from one network in an hour before it has to wait. */
const ADMIN_FAILS_PER_HOUR = 20;
const MAX_COMMANDS = 50;
const MAX_BODY = 2_000_000;

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

function json(data: unknown, status = 200, headers: HeadersInit = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
  });
}

function cors(env: Env, req: Request): Record<string, string> {
  const origin = req.headers.get('origin');
  const allowed = (env.ALLOWED_ORIGIN ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'authorization, content-type, x-admin-key, x-admin-session',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-max-age': '86400',
    vary: 'origin',
  };
}

async function body(req: Request): Promise<Record<string, unknown>> {
  const len = Number(req.headers.get('content-length') ?? 0);
  if (len > MAX_BODY) throw new HttpError(413, 'too_large');
  const text = await req.text();
  if (text.length > MAX_BODY) throw new HttpError(413, 'too_large');
  try {
    const v = JSON.parse(text);
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
    return v as Record<string, unknown>;
  } catch {
    throw new HttpError(400, 'bad_json');
  }
}

async function device(env: Env, req: Request): Promise<DeviceRow> {
  const auth = req.headers.get('authorization') ?? '';
  const m = /^Bearer ([A-Za-z0-9_-]{20,100})$/.exec(auth);
  if (!m) throw new HttpError(401, 'no_token');
  const row = await env.DB.prepare(
    `SELECT d.id, d.user_id, d.code, d.revoked_at, u.role, u.name, u.disabled_at
       FROM device d JOIN app_user u ON u.id = d.user_id WHERE d.token_hash = ?`,
  )
    .bind(await sha256Hex(m[1]!))
    .first<DeviceRow>();
  if (!row || row.revoked_at || row.disabled_at) throw new HttpError(401, 'device_not_allowed');
  return row;
}

const ADMIN_SESSION_DAYS = 30;

function adminKeyOk(env: Env, req: Request): boolean {
  // Trim both sides: a key pasted from a terminal or note often carries a space or line break.
  const key = (req.headers.get('x-admin-key') ?? '').trim();
  const expected = (env.ADMIN_KEY ?? '').trim();
  if (expected.length < 16) throw new HttpError(401, 'admin_key_not_set');
  return key.length > 0 && sameText(key, expected);
}

/**
 * Guessing the admin key or a session: wrong tries are counted per network
 * (in the same table as setup-code tries, marked "admin:"), and after
 * ADMIN_FAILS_PER_HOUR in an hour that network has to wait, even with the right key.
 */
async function adminLimit(env: Env, req: Request): Promise<string> {
  const ip = `admin:${req.headers.get('cf-connecting-ip') ?? 'unknown'}`;
  const hourAgo = new Date(Date.now() - 3600_000).toISOString();
  const fails = await env.DB.prepare('SELECT COUNT(*) AS n FROM enroll_attempt WHERE ip = ? AND at > ?').bind(ip, hourAgo).first<{ n: number }>();
  if ((fails?.n ?? 0) >= ADMIN_FAILS_PER_HOUR) throw new HttpError(429, 'too_many_tries');
  return ip;
}

async function adminFailed(env: Env, ip: string, e: HttpError): Promise<never> {
  await env.DB.prepare('INSERT INTO enroll_attempt (ip, at) VALUES (?, ?)').bind(ip, new Date().toISOString()).run();
  throw e;
}

/** The admin key itself, or a live setup-screen session made with the current key. */
async function admin(env: Env, req: Request): Promise<void> {
  const ip = await adminLimit(env, req);
  if (adminKeyOk(env, req)) return;
  const m = /^([A-Za-z0-9_-]{20,100})$/.exec((req.headers.get('x-admin-session') ?? '').trim());
  if (m) {
    const now = new Date().toISOString();
    const row = await env.DB.prepare('SELECT key_hash, expires_at, revoked_at FROM admin_session WHERE token_hash = ?')
      .bind(await sha256Hex(m[1]!))
      .first<{ key_hash: string; expires_at: string; revoked_at: string | null }>();
    if (row && !row.revoked_at && row.expires_at > now && row.key_hash === (await sha256Hex((env.ADMIN_KEY ?? '').trim()))) {
      await env.DB.prepare('UPDATE admin_session SET last_used_at = ? WHERE token_hash = ?').bind(now, await sha256Hex(m[1]!)).run();
      return;
    }
    return adminFailed(env, ip, new HttpError(401, 'session_ended'));
  }
  return adminFailed(env, ip, new HttpError(401, 'not_admin'));
}

// ---- device routes -------------------------------------------------------

async function enroll(env: Env, req: Request): Promise<Response> {
  const b = await body(req);
  const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
  const now = new Date();
  const hourAgo = new Date(now.getTime() - 3600_000).toISOString();
  const tries = await env.DB.prepare('SELECT COUNT(*) AS n FROM enroll_attempt WHERE ip = ? AND at > ?').bind(ip, hourAgo).first<{ n: number }>();
  if ((tries?.n ?? 0) >= ENROLL_TRIES_PER_HOUR) throw new HttpError(429, 'too_many_tries');
  await env.DB.batch([
    env.DB.prepare('INSERT INTO enroll_attempt (ip, at) VALUES (?, ?)').bind(ip, now.toISOString()),
    // Tries older than a day are no longer needed.
    env.DB.prepare('DELETE FROM enroll_attempt WHERE at < ?').bind(new Date(now.getTime() - 86400_000).toISOString()),
  ]);

  const code = typeof b['code'] === 'string' ? b['code'].replace(/\D/g, '') : '';
  if (code.length !== 8) throw new HttpError(400, 'bad_code');
  const row = await env.DB.prepare(
    `SELECT e.code_hash, e.user_id, e.expires_at, e.used_at, u.name, u.role, u.disabled_at
       FROM enroll_code e JOIN app_user u ON u.id = e.user_id WHERE e.code_hash = ?`,
  )
    .bind(await sha256Hex(code))
    .first<{ code_hash: string; user_id: string; expires_at: string; used_at: string | null; name: string; role: Role; disabled_at: string | null }>();
  if (!row || row.used_at || row.disabled_at || Date.parse(row.expires_at) < now.getTime()) throw new HttpError(400, 'bad_code');

  const token = randomToken();
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM device').first<{ n: number }>();
  const deviceCode = `D${(count?.n ?? 0) + 1}`;
  const deviceId = crypto.randomUUID();
  const name = typeof b['deviceName'] === 'string' ? b['deviceName'].slice(0, 60) : null;
  const used = await env.DB.batch([
    env.DB.prepare('UPDATE enroll_code SET used_at = ? WHERE code_hash = ? AND used_at IS NULL').bind(now.toISOString(), row.code_hash),
    env.DB.prepare('INSERT INTO device (id, user_id, code, name, token_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(
      deviceId,
      row.user_id,
      deviceCode,
      name,
      await sha256Hex(token),
      now.toISOString(),
    ),
  ]);
  if (!used[0]!.meta.changes) throw new HttpError(400, 'bad_code');
  return json({ token, deviceCode, user: { id: row.user_id, name: row.name, role: row.role } });
}

async function getState(env: Env, req: Request): Promise<Response> {
  const d = await device(env, req);
  const now = new Date().toISOString();
  await env.DB.prepare('UPDATE device SET last_seen_at = ? WHERE id = ?').bind(now, d.id).run();
  const state = stateFor(await loadState(env.DB), d.role);
  return json({ state, serverTime: now, me: { id: d.user_id, name: d.name, role: d.role, deviceCode: d.code } });
}

interface CommandResult {
  id: string;
  ok: boolean;
  error?: string;
  detail?: string;
}

/** Signed advances get a fingerprint of everything that was signed, so a later change would show. */
async function sealAdvance(state: State, changes: Change[]): Promise<void> {
  for (const ch of changes) {
    if (ch.table !== 'advance' || ch.op !== 'update' || ch.row['status'] !== 'active') continue;
    const adv = state.advance.find((a) => a.id === ch.row['id']);
    if (!adv) continue;
    const signed = { ...adv, ...ch.row };
    ch.row['docHash'] = await sha256Hex(
      canonicalJson({
        advanceId: signed.id,
        partyType: signed.partyType,
        partyId: signed.partyId,
        amountCents: signed.amountCents,
        dueDate: signed.dueDate,
        repayment: signed.repayment,
        interestType: signed.interestType,
        interestRateBp: signed.interestRateBp,
        interestStart: signed.interestStart,
        interestCents: signed.interestCents,
        termsText: signed.termsText,
        borrowerSignature: signed.borrowerSignature,
        ownerSignature: signed.ownerSignature,
        signedBy: signed.signedBy,
        signedAt: signed.signedAt,
        signedDevice: signed.signedDevice,
      }),
    );
  }
}

async function postCommands(env: Env, req: Request): Promise<Response> {
  const d = await device(env, req);
  const b = await body(req);
  const list = b['commands'];
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_COMMANDS) throw new HttpError(400, 'bad_commands');
  const actor: Actor = { userId: d.user_id, role: d.role, deviceCode: d.code };
  let state = await loadState(env.DB);
  const results: CommandResult[] = [];

  for (const raw of list) {
    const cmd = raw as CommandEnvelope;
    const cmdId = typeof cmd?.id === 'string' ? cmd.id.slice(0, 64) : '';
    if (!cmdId || !COMMAND_TYPES.includes(cmd?.type)) {
      results.push({ id: cmdId, ok: false, error: 'bad_input' });
      continue;
    }
    // A resend of something already handled gets the same answer.
    const seen = await env.DB.prepare('SELECT ok, error FROM command_log WHERE id = ?').bind(cmdId).first<{ ok: number; error: string | null }>();
    if (seen) {
      results.push({ id: cmdId, ok: !!seen.ok, ...(seen.error ? { error: seen.error } : {}) });
      continue;
    }
    const serverNow = new Date().toISOString();
    const res = applyCommand(state, cmd, actor, serverNow);
    const log = env.DB.prepare(
      'INSERT INTO command_log (id, type, user_id, device_id, device_time, server_time, payload, ok, error) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
    ).bind(cmdId, cmd.type, d.user_id, d.id, String(cmd.at).slice(0, 40), serverNow, JSON.stringify(cmd.payload ?? {}).slice(0, 400_000), res.ok ? 1 : 0, res.ok ? null : res.error);
    if (!res.ok) {
      await log.run();
      results.push({ id: cmdId, ok: false, error: res.error, ...(res.detail ? { detail: res.detail } : {}) });
      continue;
    }
    await sealAdvance(state, res.changes);
    const statements = [log, ...res.changes.map((ch) => changeStatement(env.DB, ch))];
    for (const ch of res.changes) {
      const a = auditFor(state, ch);
      if (a) {
        statements.push(
          env.DB.prepare('INSERT INTO audit_log (command_id, user_id, table_name, record_id, before, after, at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(
            cmdId,
            d.user_id,
            ch.table,
            a.recordId,
            a.before,
            a.after,
            serverNow,
          ),
        );
      }
    }
    // An erased entry leaves no copy behind: its old audit lines go, and the command
    // that made it keeps its id (so a resend is still known) but not what it held.
    for (const ch of res.changes) {
      if (ch.op !== 'delete') continue;
      const recordId = String(ch.row['id']);
      statements.push(env.DB.prepare('DELETE FROM audit_log WHERE record_id = ?').bind(recordId));
      statements.push(env.DB.prepare("UPDATE command_log SET payload = '{}' WHERE id = ?").bind(recordId.split(':')[0]!));
    }
    try {
      await env.DB.batch(statements); // all or nothing
    } catch (e) {
      console.error('command failed to save', cmdId, e);
      results.push({ id: cmdId, ok: false, error: 'save_failed' });
      continue; // not logged, so the app can send it again
    }
    state = applyChanges(state, res.changes);
    results.push({ id: cmdId, ok: true });
  }
  return json({ results, serverTime: new Date().toISOString() });
}

/** A phone signs itself out: its token stops working, like a phone Jomz removed. */
async function signOut(env: Env, req: Request): Promise<Response> {
  const d = await device(env, req);
  await env.DB.prepare('UPDATE device SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').bind(new Date().toISOString(), d.id).run();
  return json({ ok: true });
}

// ---- people (admin) --------------------------------------------------------

interface UserRow {
  id: string;
  name: string;
  role: Role;
  disabled_at: string | null;
}

async function adminUser(env: Env, id: string): Promise<UserRow> {
  const u = await env.DB.prepare('SELECT id, name, role, disabled_at FROM app_user WHERE id = ?').bind(id).first<UserRow>();
  if (!u) throw new HttpError(404, 'not_found');
  return u;
}

/**
 * Columns that can hold a person's id: who made, paid, approved, signed or
 * holds something. Worked out from the synced schema, so new tables are
 * covered without a change here. PINs are a person's own setup, not a record.
 */
const PERSON_COLUMNS: [string, string[]][] = (Object.entries(COLUMNS) as [string, readonly string[]][])
  .filter(([t]) => t !== 'app_user' && t !== 'pin')
  .map(([t, cols]): [string, string[]] => [t, cols.filter((c) => /(By|Id|Holder)$/.test(c)).map(toSnake)])
  .filter(([, cols]) => cols.length > 0)
  .concat([
    ['command_log', ['user_id']],
    ['audit_log', ['user_id']],
  ]);

/** How many entries, logs or other people's records name this person. */
async function recordCount(env: Env, userId: string): Promise<number> {
  const stmts = PERSON_COLUMNS.map(([t, cols]) =>
    env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${cols.map((c) => `${c} = ?`).join(' OR ')}`).bind(...cols.map(() => userId)),
  );
  const results = await env.DB.batch(stmts);
  return results.reduce((sum, r) => sum + Number((r.results[0] as { n: number } | undefined)?.n ?? 0), 0);
}

async function activeOwners(env: Env): Promise<number> {
  const r = await env.DB.prepare("SELECT COUNT(*) AS n FROM app_user WHERE role = 'owner' AND disabled_at IS NULL").first<{ n: number }>();
  return r?.n ?? 0;
}

/** Change a person's name, or move them between owner and manager. The site tablet keeps its role. */
async function editUser(env: Env, id: string, b: Record<string, unknown>) {
  const user = await adminUser(env, id);
  const name = b['name'] === undefined ? user.name : typeof b['name'] === 'string' ? b['name'].trim().slice(0, 60) : '';
  const role = b['role'] === undefined ? user.role : b['role'];
  if (!name) throw new HttpError(400, 'bad_input');
  if (role !== user.role) {
    if ((role !== 'owner' && role !== 'manager') || user.role === 'site') throw new HttpError(400, 'bad_input');
    if (user.role === 'owner' && !user.disabled_at && (await activeOwners(env)) <= 1) throw new HttpError(409, 'last_owner');
  }
  await env.DB.prepare('UPDATE app_user SET name = ?, role = ? WHERE id = ?').bind(name, role, id).run();
  return { id, name, role };
}

/**
 * Remove a person. Someone with no records at all is deleted outright, with
 * their phones and setup codes. Anyone else is kept for the books (past
 * entries, cash and advances still name them) but taken off every list:
 * they can no longer sign in, their phones stop working and setup codes for
 * them no longer work. The last owner cannot be removed.
 */
async function removeUser(env: Env, id: string, now: string): Promise<{ removed: 'deleted' | 'kept_for_records'; records: number }> {
  const user = await adminUser(env, id);
  if (user.role === 'owner' && !user.disabled_at && (await activeOwners(env)) <= 1) throw new HttpError(409, 'last_owner');
  const records = await recordCount(env, id);
  if (records === 0) {
    await env.DB.batch([
      env.DB.prepare("DELETE FROM pin WHERE id = ? AND kind = 'staff'").bind(id),
      env.DB.prepare('DELETE FROM enroll_code WHERE user_id = ?').bind(id),
      env.DB.prepare('DELETE FROM device WHERE user_id = ?').bind(id),
      env.DB.prepare('DELETE FROM app_user WHERE id = ?').bind(id),
    ]);
    return { removed: 'deleted', records };
  }
  await env.DB.batch([
    env.DB.prepare('UPDATE app_user SET disabled_at = COALESCE(disabled_at, ?) WHERE id = ?').bind(now, id),
    env.DB.prepare('UPDATE device SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').bind(now, id),
    env.DB.prepare('UPDATE enroll_code SET used_at = ? WHERE user_id = ? AND used_at IS NULL').bind(now, id),
  ]);
  return { removed: 'kept_for_records', records };
}

// ---- admin routes (Jomz) -------------------------------------------------

async function adminRoute(env: Env, req: Request, path: string): Promise<Response> {
  const now = new Date().toISOString();
  // Sign in once with the key; the device keeps a 30-day session token, never the key.
  if (req.method === 'POST' && path === '/api/admin/session') {
    const ip = await adminLimit(env, req);
    if (!adminKeyOk(env, req)) await adminFailed(env, ip, new HttpError(401, 'not_admin'));
    const token = randomToken();
    const expiresAt = new Date(Date.now() + ADMIN_SESSION_DAYS * 86400_000).toISOString();
    await env.DB.prepare('INSERT INTO admin_session (token_hash, key_hash, created_at, expires_at) VALUES (?, ?, ?, ?)')
      .bind(await sha256Hex(token), await sha256Hex((env.ADMIN_KEY ?? '').trim()), now, expiresAt)
      .run();
    return json({ token, expiresAt });
  }
  if (req.method === 'POST' && path === '/api/admin/session/end') {
    const t = (req.headers.get('x-admin-session') ?? '').trim();
    if (t) await env.DB.prepare('UPDATE admin_session SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL').bind(now, await sha256Hex(t)).run();
    return json({ ok: true });
  }
  await admin(env, req);
  if (req.method === 'GET' && path === '/api/admin/users') {
    const users = await env.DB.prepare('SELECT id, name, role, disabled_at, created_at FROM app_user ORDER BY created_at').all();
    const devices = await env.DB.prepare('SELECT id, user_id, code, name, created_at, last_seen_at, revoked_at FROM device ORDER BY created_at').all();
    return json({ users: users.results, devices: devices.results });
  }
  if (req.method === 'POST' && path === '/api/admin/users') {
    const b = await body(req);
    const name = typeof b['name'] === 'string' ? b['name'].trim().slice(0, 60) : '';
    const role = b['role'];
    if (!name || (role !== 'owner' && role !== 'manager' && role !== 'site')) throw new HttpError(400, 'bad_input');
    const id = crypto.randomUUID();
    await env.DB.prepare('INSERT INTO app_user (id, name, role, created_at) VALUES (?, ?, ?, ?)').bind(id, name, role, now).run();
    return json({ id, name, role });
  }
  if (req.method === 'POST' && path === '/api/admin/enroll-codes') {
    const b = await body(req);
    const user = await env.DB.prepare('SELECT id FROM app_user WHERE id = ? AND disabled_at IS NULL').bind(String(b['userId'] ?? '')).first();
    if (!user) throw new HttpError(404, 'not_found');
    const code = randomDigits(8);
    const expiresAt = new Date(Date.now() + ENROLL_CODE_HOURS * 3600_000).toISOString();
    await env.DB.prepare('INSERT INTO enroll_code (code_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').bind(await sha256Hex(code), user['id'], expiresAt, now).run();
    return json({ code, expiresAt });
  }
  let m = /^\/api\/admin\/devices\/([A-Za-z0-9-]{1,64})\/revoke$/.exec(path);
  if (req.method === 'POST' && m) {
    await env.DB.prepare('UPDATE device SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').bind(now, m[1]).run();
    return json({ ok: true });
  }
  m = /^\/api\/admin\/users\/([A-Za-z0-9-]{1,64})(?:\/(records|remove|restore|disable))?$/.exec(path);
  if (req.method === 'GET' && m && m[2] === 'records') {
    const user = await adminUser(env, m[1]!);
    return json({ id: user.id, records: await recordCount(env, user.id) });
  }
  if (req.method === 'POST' && m && !m[2]) return json(await editUser(env, m[1]!, await body(req)));
  if (req.method === 'POST' && m && (m[2] === 'remove' || m[2] === 'disable')) return json(await removeUser(env, m[1]!, now));
  if (req.method === 'POST' && m && m[2] === 'restore') {
    const user = await adminUser(env, m[1]!);
    await env.DB.prepare('UPDATE app_user SET disabled_at = NULL WHERE id = ?').bind(user.id).run();
    return json({ ok: true });
  }
  throw new HttpError(404, 'not_found');
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const path = new URL(req.url).pathname;
    const headers = cors(env, req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    try {
      let res: Response;
      if (req.method === 'GET' && path === '/api/health') res = json({ ok: true });
      else if (req.method === 'POST' && path === '/api/enroll') res = await enroll(env, req);
      else if (req.method === 'GET' && path === '/api/state') res = await getState(env, req);
      else if (req.method === 'POST' && path === '/api/commands') res = await postCommands(env, req);
      else if (req.method === 'POST' && path === '/api/sign-out') res = await signOut(env, req);
      else if (path.startsWith('/api/admin/')) res = await adminRoute(env, req, path);
      else throw new HttpError(404, 'not_found');
      for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
      return res;
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.code }, e.status, headers);
      console.error(e);
      return json({ error: 'server_error' }, 500, headers);
    }
  },
};
