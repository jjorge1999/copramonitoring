import { COLUMNS, emptyState, keyOf, live, toCamel, toSnake, type Change, type Role, type State, type TableName } from '@copra/core';

const TABLES = Object.keys(COLUMNS) as TableName[];

function camelRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) out[toCamel(k)] = v;
  return out;
}

/** The whole book, as the app and the reducer see it. Phase 1 volumes are small. */
export async function loadState(db: D1Database): Promise<State> {
  const state = emptyState();
  const results = await db.batch(TABLES.map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`)));
  TABLES.forEach((t, i) => {
    (state as unknown as Record<string, unknown[]>)[t] = (results[i]!.results as Record<string, unknown>[]).map(camelRow);
  });
  // Users go to the app as names and roles only.
  state.app_user = state.app_user.map((u) => ({ id: u.id, name: u.name, role: u.role, disabledAt: u.disabledAt, createdAt: u.createdAt }));
  return state;
}

/**
 * What each device gets. Phones get the whole book, without tablet PIN hashes
 * (only whether an owner or the manager has set one). The site tablet gets
 * only what the loader screens need: loaders, their rates, taps, loading jobs,
 * their advances (without signatures) and the PINs it checks.
 */
export function stateFor(state: State, role: Role): State {
  if (role !== 'site') {
    return { ...state, deletion_log: role === 'owner' ? state.deletion_log : [], pin: state.pin.filter((p) => p.kind === 'staff').map((p) => ({ ...p, salt: '', hash: '' })) };
  }
  const loaders = new Set(state.worker.filter((w) => w.kind === 'loader').map((w) => w.id));
  const advances = live(state.advance)
    .filter((a) => a.partyType === 'worker' && loaders.has(a.partyId) && a.status === 'active')
    .map((a) => ({ ...a, termsText: null, borrowerSignature: null, ownerSignature: null, purpose: null }));
  const advanceIds = new Set(advances.map((a) => a.id));
  const out = emptyState();
  out.app_user = state.app_user.map((u) => ({ ...u }));
  out.worker = state.worker.filter((w) => loaders.has(w.id));
  out.worker_rate = state.worker_rate.filter((r) => loaders.has(r.workerId)).map((r) => ({ ...r, acceptanceSignature: r.acceptanceSignature ? '[signed]' : null }));
  out.time_log = state.time_log.filter((l) => loaders.has(l.workerId));
  out.loading_job = state.loading_job;
  out.loading_job_crew = state.loading_job_crew;
  out.advance = advances;
  out.advance_repayment = state.advance_repayment.filter((r) => advanceIds.has(r.advanceId));
  out.payslip = state.payslip.filter((p) => loaders.has(p.workerId));
  out.setting = state.setting;
  out.pin = state.pin;
  // For pay by the kilo loaded and same-day extra pay on My record: only the weight of each truck, nothing about money.
  out.pay_adjustment = state.pay_adjustment.filter((a) => loaders.has(a.workerId));
  out.delivery = state.delivery.map((d) => ({ ...emptyDelivery, id: d.id, loadedG: d.loadedG, targetKg: d.targetKg, voidedAt: d.voidedAt }));
  return out;
}

/** A delivery with every field blank, so the tablet's copy carries only what loader pay needs. */
const emptyDelivery = Object.fromEntries(COLUMNS.delivery.map((c) => [c, null])) as unknown as State['delivery'][number];

function value(v: unknown): string | number | null {
  if (v === undefined || v === null) return null;
  if (typeof v === 'number' || typeof v === 'string') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  throw new Error('unsupported value');
}

/** SQL for one change. Only known columns are written. */
export function changeStatement(db: D1Database, ch: Change): D1PreparedStatement {
  const allowed = new Set(COLUMNS[ch.table]);
  const key = keyOf(ch.table);
  const fields = Object.keys(ch.row).filter((f) => allowed.has(f));
  if (ch.op === 'delete') {
    return db.prepare(`DELETE FROM ${ch.table} WHERE ${key} = ?`).bind(value(ch.row[key]));
  }
  if (ch.op === 'insert' || ch.table === 'setting') {
    const cols = fields.map(toSnake);
    const conflict =
      ch.table === 'setting'
        ? `ON CONFLICT(key) DO UPDATE SET ${cols.filter((c) => c !== 'key').map((c) => `${c} = excluded.${c}`).join(', ')}`
        : 'ON CONFLICT DO NOTHING';
    return db
      .prepare(`INSERT INTO ${ch.table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')}) ${conflict}`)
      .bind(...fields.map((f) => value(ch.row[f])));
  }
  const sets = fields.filter((f) => f !== key);
  return db
    .prepare(`UPDATE ${ch.table} SET ${sets.map((f) => `${toSnake(f)} = ?`).join(', ')} WHERE ${key} = ?`)
    .bind(...sets.map((f) => value(ch.row[f])), value(ch.row[key]));
}

/** Before-and-after of the fields an update changes, for the audit log. */
export function auditFor(state: State, ch: Change): { recordId: string; before: string | null; after: string } | null {
  if (ch.op !== 'update') return null;
  const key = keyOf(ch.table);
  const rows = state[ch.table] as unknown as Record<string, unknown>[];
  const prev = rows.find((r) => r[key] === ch.row[key]);
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(ch.row)) {
    if (k === key) continue;
    // Signatures are long; the audit keeps only whether one was added.
    const shorten = (x: unknown) => (typeof x === 'string' && x.startsWith('data:image/') ? '[signature]' : x);
    before[k] = shorten(prev?.[k] ?? null);
    after[k] = shorten(v);
  }
  return { recordId: String(ch.row[key]), before: prev ? JSON.stringify(before) : null, after: JSON.stringify(after) };
}
