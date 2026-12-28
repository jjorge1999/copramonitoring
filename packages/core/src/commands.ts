/**
 * Every change to the books is a command. The same function runs on the
 * phone (so an entry shows at once, even offline) and on the server (which
 * re-checks and saves it). It never trusts totals from the phone: deductions,
 * amounts, advance deductions and cash paid are worked out here.
 *
 * Records made by a command get ids derived from the command id, so the phone
 * and the server produce the same rows and a command sent twice is harmless.
 */
import { interestFor, MAX_INTEREST_BP, openAdvancesFor, splitDeduction, totalDue } from './advances';
import { addDays, paySheet, weekStartFor } from './loaders';
import { holderBalance } from './ledger';
import { deductionGrams, moistureDeduction } from './moisture';
import { priceFor, sellPrice } from './prices';
import { stockSummary } from './stock';
import { isDateString, isIsoTime, manilaDate } from './time';
import {
  CASH_OUT_CATEGORIES,
  LOADER_PAY_TYPES,
  live,
  type PayAdjustment,
  type PayType,
  type Advance,
  type AdvanceRepayment,
  type DryingBatch,
  type StockCount,
  type InterestType,
  type Payslip,
  type TimeLog,
  type TimeType,
  type ApprovalRequest,
  type MoneyEntry,
  type Delivery,
  type DeletionLog,
  type Purchase,
  type Role,
  type SettingKey,
  type State,
  type TableName,
  type WorkerRate,
} from './types';
import { setting } from './dashboard';
import { acceptedRateAt, haulPay, openRate, workerPay } from './workers';
import { farmerRemoveBlock, isRemoved, workerRemoveBlock } from './people';
import { amountFor, formatKg, formatPesos, kgToG, pctToTenths } from './units';
import { shareholderOwed } from './shares';

export interface Actor {
  userId: string;
  role: Role;
  /** Short code of the device, used in ticket numbers (e.g. "M1"). */
  deviceCode: string;
}

export const COMMAND_TYPES = [
  'add_farmer',
  'add_buyer',
  'add_worker',
  'set_farmer_price',
  'set_worker_rate',
  'accept_rate',
  'purchase',
  'delivery_plan',
  'delivery_load',
  'delivery_settle',
  'cash_out',
  'cash_in',
  'cash_count',
  'pay_worker',
  'set_buy_price',
  'decide_request',
  'advance_create',
  'advance_sign',
  'advance_repay_cash',
  'void',
  'set_setting',
  'time_log',
  'loading_done',
  'loading_job_add',
  'fix_time',
  'set_pin',
  'pay_week',
  'drying_start',
  'drying_done',
  'stock_count',
  'stock_count_accept',
  'remove_farmer',
  'restore_farmer',
  'remove_worker',
  'restore_worker',
  'pay_adjust',
  'add_shareholder',
  'set_shares',
  'share_choice',
  'share_payout',
  'erase',
] as const;
export type CommandType = (typeof COMMAND_TYPES)[number];

/** All the site tablet can do: loaders' taps, rate acceptance, and the manager adding a loader or setting a loader's PIN. */
export const SITE_COMMANDS: readonly CommandType[] = ['time_log', 'loading_done', 'accept_rate', 'add_worker', 'set_pin'];
/** Commands only the site tablet sends. */
const TABLET_ONLY: readonly CommandType[] = ['time_log', 'loading_done'];

export interface CommandEnvelope {
  /** UUID made on the device. */
  id: string;
  type: CommandType;
  /** Device time when the person tapped Yes. */
  at: string;
  payload: Record<string, unknown>;
}

export interface Change {
  table: TableName;
  op: 'insert' | 'update' | 'delete';
  /** For 'update', the key plus the fields that change; for 'delete', the key alone. */
  row: Record<string, unknown>;
}

export type ErrorCode =
  | 'bad_input'
  | 'not_allowed'
  | 'not_found'
  | 'wrong_state'
  | 'moisture_reject'
  | 'duplicate_ticket'
  | 'too_much'
  | 'rate_not_accepted'
  | 'clock_wrong'
  | 'nothing_due'
  | 'week_paid'
  | 'removed'
  | 'has_advance'
  | 'pay_owed'
  | 'on_site'
  | 'copra_on_truck';

export type ApplyResult = { ok: true; changes: Change[] } | { ok: false; error: ErrorCode; detail?: string };

class Fail extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly detail?: string,
  ) {
    super(code);
  }
}

const fail = (code: ErrorCode, detail?: string): never => {
  throw new Fail(code, detail);
};

// ---- input helpers -------------------------------------------------------

function text(p: Record<string, unknown>, key: string, max: number, required = true): string | null {
  const v = p[key];
  if (v == null || v === '') return required ? fail('bad_input', key) : null;
  if (typeof v !== 'string') return fail('bad_input', key);
  const s = v.trim().replace(/\s+/g, ' ');
  if (!s && required) return fail('bad_input', key);
  if (s.length > max) return fail('bad_input', key);
  return s || null;
}

function num(p: Record<string, unknown>, key: string, min: number, max: number, required = true): number | null {
  const v = p[key];
  if (v == null || v === '') return required ? fail('bad_input', key) : null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) return fail('bad_input', key);
  return v;
}

function int(p: Record<string, unknown>, key: string, min: number, max: number, required = true): number | null {
  const v = num(p, key, min, max, required);
  if (v != null && !Number.isInteger(v)) fail('bad_input', key);
  return v;
}

function id(p: Record<string, unknown>, key: string, required = true): string | null {
  const v = p[key];
  if (v == null) return required ? fail('bad_input', key) : null;
  if (typeof v !== 'string' || !/^[A-Za-z0-9:_-]{1,80}$/.test(v)) return fail('bad_input', key);
  return v;
}

function oneOf<T extends string>(p: Record<string, unknown>, key: string, values: readonly T[]): T {
  const v = p[key];
  if (typeof v !== 'string' || !values.includes(v as T)) return fail('bad_input', key);
  return v as T;
}

function signature(p: Record<string, unknown>, key: string): string {
  const v = p[key];
  if (typeof v !== 'string' || !v.startsWith('data:image/png;base64,') || v.length < 100 || v.length > 300_000) {
    return fail('bad_input', key);
  }
  return v;
}

const MAX_KG = 100_000; // one entry
const MAX_CENTS = 100_000_000_00; // ₱100M
const MAX_PRICE = 1_000_00; // ₱1,000 per kilo

/** Interest from a payload: none, or a rate per month or per year within the limits. */
function interestTerms(p: Record<string, unknown>): { interestType: InterestType; interestRateBp: number } {
  const interestType: InterestType = p['interestType'] == null ? 'none' : oneOf(p, 'interestType', ['none', 'month', 'year'] as const);
  const interestRateBp = interestType === 'none' ? 0 : int(p, 'interestRateBp', 1, MAX_INTEREST_BP[interestType])!;
  return { interestType, interestRateBp };
}

function requireOwner(actor: Actor) {
  if (actor.role !== 'owner') fail('not_allowed');
}

function ticketOk(t: string) {
  return /^[A-Z0-9]{1,4}-\d{1,7}$/.test(t);
}

function voidFields() {
  return { voidedAt: null, voidedBy: null, voidReason: null };
}

function money(
  cmd: CommandEnvelope,
  idSuffix: string,
  fields: Pick<MoneyEntry, 'category' | 'amountCents' | 'fromHolder' | 'toHolder' | 'linkType' | 'linkId' | 'note'>,
  actor: Actor,
  serverNow: string | null,
): Change {
  const row: MoneyEntry = {
    id: cmd.id + idSuffix,
    date: cmd.at,
    ...fields,
    createdBy: actor.userId,
    createdAt: cmd.at,
    syncedAt: serverNow,
    ...voidFields(),
  };
  return { table: 'money_entry', op: 'insert', row: { ...row } };
}

function activeUser(state: State, userId: string) {
  const u = state.app_user.find((x) => x.id === userId && !x.disabledAt);
  return u ?? fail('not_found', 'user');
}

/** A loader's pay scheme from a payload: per day unless another is chosen. Haulers are always per kilo hauled. */
function loaderPayType(p: Record<string, unknown>, kind: 'loader' | 'hauler'): PayType {
  if (kind === 'hauler') return 'per_kg';
  return p['payType'] == null ? 'daily' : oneOf(p, 'payType', LOADER_PAY_TYPES);
}

/** The highest rate allowed for each scheme, to catch a slip of the finger. */
const MAX_RATE: Record<PayType, number> = { daily: 1_000_000, half_day: 1_000_000, per_truck: 1_000_000, per_kg_loaded: MAX_PRICE, per_kg: MAX_PRICE };

function newRate(state: State, cmd: CommandEnvelope, actor: Actor, workerId: string, kind: 'loader' | 'hauler', rateCents: number | null, payType: PayType = kind === 'hauler' ? 'per_kg' : 'daily'): Change[] {
  const def = setting(state, kind === 'hauler' ? 'default_haul_cents_per_kg' : 'default_daily_cents');
  // Without a rate given, a per-day loader or a hauler gets the owners' default; other schemes need a rate.
  const rate = rateCents ?? (payType === 'daily' || payType === 'per_kg' ? def : 0);
  if (!rate || rate <= 0 || rate > MAX_RATE[payType]) fail('bad_input', 'rateCents');
  // The manager can offer the owners' default as it is; any other rate or scheme needs an owner first.
  const isDefault = (payType === 'daily' || payType === 'per_kg') && rate === def;
  const needsOwner = actor.role !== 'owner' && !isDefault;
  const changes: Change[] = [];
  const open = openRate(state, workerId);
  if (open) changes.push({ table: 'worker_rate', op: 'update', row: { id: open.id, status: 'declined' } });
  const row: WorkerRate = {
    id: cmd.id + ':rate',
    workerId,
    payType,
    rateCents: rate,
    status: needsOwner ? 'pending' : 'offered',
    setBy: actor.userId,
    setAt: cmd.at,
    decidedBy: needsOwner ? null : actor.userId,
    acceptedAt: null,
    acceptanceSignature: null,
    createdAt: cmd.at,
  };
  changes.push({ table: 'worker_rate', op: 'insert', row: { ...row } });
  if (needsOwner) {
    const req: ApprovalRequest = {
      id: cmd.id + ':q',
      type: 'worker_rate',
      refId: row.id,
      centsPerKg: null,
      note: null,
      status: 'pending',
      requestedBy: actor.userId,
      requestedAt: cmd.at,
      decidedBy: null,
      decidedAt: null,
    };
    changes.push({ table: 'request', op: 'insert', row: { ...req } });
  }
  return changes;
}

// ---- the reducer ---------------------------------------------------------

export function applyCommand(state: State, cmd: CommandEnvelope, actor: Actor, serverNow: string | null): ApplyResult {
  try {
    if (!cmd || typeof cmd.id !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(cmd.id)) fail('bad_input', 'id');
    if (!isIsoTime(cmd.at)) fail('bad_input', 'at');
    if (serverNow && Date.parse(cmd.at) > Date.parse(serverNow) + 60 * 60 * 1000) fail('clock_wrong');
    const p = cmd.payload && typeof cmd.payload === 'object' ? cmd.payload : fail('bad_input', 'payload');
    if (actor.role === 'site' ? !SITE_COMMANDS.includes(cmd.type) : TABLET_ONLY.includes(cmd.type)) fail('not_allowed');
    return { ok: true, changes: handlers[cmd.type] ? handlers[cmd.type](state, cmd, p, actor, serverNow) : fail('bad_input', 'type') };
  } catch (e) {
    if (e instanceof Fail) return { ok: false, error: e.code, ...(e.detail ? { detail: e.detail } : {}) };
    throw e;
  }
}

type Handler = (state: State, cmd: CommandEnvelope, p: Record<string, unknown>, actor: Actor, serverNow: string | null) => Change[];

const handlers: Record<CommandType, Handler> = {
  add_farmer(state, cmd, p, actor) {
    return [
      {
        table: 'farmer',
        op: 'insert',
        row: { id: cmd.id, name: text(p, 'name', 80), barangay: text(p, 'barangay', 80, false), phone: text(p, 'phone', 20, false), createdBy: actor.userId, createdAt: cmd.at, removedAt: null, removedBy: null },
      },
    ];
  },

  add_buyer(state, cmd, p, actor) {
    return [
      {
        table: 'buyer',
        op: 'insert',
        row: { id: cmd.id, name: text(p, 'name', 80), truckloadKg: int(p, 'truckloadKg', 1, MAX_KG, false), createdBy: actor.userId, createdAt: cmd.at },
      },
    ];
  },

  add_worker(state, cmd, p, actor) {
    const kind = oneOf(p, 'kind', ['loader', 'hauler'] as const);
    // On the site tablet, the manager or an owner adds a loader after entering their tablet PIN.
    const by = actor.role === 'site' ? staffAt(state, p, actor) : actor;
    if (actor.role === 'site' && kind !== 'loader') fail('not_allowed');
    const payType = loaderPayType(p, kind);
    const rateCents = int(p, 'rateCents', 1, MAX_RATE[payType], false);
    return [
      { table: 'worker', op: 'insert', row: { id: cmd.id, name: text(p, 'name', 80), kind, createdBy: by.userId, createdAt: cmd.at, removedAt: null, removedBy: null } },
      ...newRate(state, cmd, by, cmd.id, kind, rateCents, payType),
    ];
  },

  set_farmer_price(state, cmd, p, actor) {
    const farmer = state.farmer.find((f) => f.id === id(p, 'farmerId')) ?? fail('not_found', 'farmer');
    const mode = oneOf(p, 'mode', ['delivered', 'pickup'] as const);
    return [farmerPriceRow(cmd, '', farmer.id, mode, int(p, 'centsPerKg', 1, MAX_PRICE)!, actor)];
  },

  set_worker_rate(state, cmd, p, actor) {
    const worker = state.worker.find((w) => w.id === id(p, 'workerId')) ?? fail('not_found', 'worker');
    const payType = loaderPayType(p, worker.kind);
    const rateCents = int(p, 'rateCents', 1, MAX_RATE[payType]);
    return newRate(state, cmd, actor, worker.id, worker.kind, rateCents, payType);
  },

  accept_rate(state, cmd, p, actor) {
    const rate = state.worker_rate.find((r) => r.id === id(p, 'rateId')) ?? fail('not_found', 'rate');
    if (rate.status !== 'offered') fail('wrong_state');
    // Loaders accept their own rate on the tablet, whatever the scheme; haulers accept on a phone.
    if (actor.role === 'site' && rate.payType === 'per_kg') fail('not_allowed');
    return [{ table: 'worker_rate', op: 'update', row: { id: rate.id, status: 'accepted', acceptedAt: cmd.at, acceptanceSignature: signature(p, 'signature') } }];
  },

  purchase(state, cmd, p, actor, serverNow) {
    const ticketNo = text(p, 'ticketNo', 20)!;
    if (!ticketOk(ticketNo)) fail('bad_input', 'ticketNo');
    if (state.purchase.some((x) => x.ticketNo === ticketNo && x.id !== cmd.id)) fail('duplicate_ticket');
    const farmer = state.farmer.find((f) => f.id === id(p, 'farmerId')) ?? fail('not_found', 'farmer');
    if (isRemoved(farmer, cmd.at)) fail('removed', 'farmer');
    const grossG = kgToG(num(p, 'grossKg', 0.1, MAX_KG)!);
    const moistureTenths = pctToTenths(num(p, 'moisturePct', 0, 100)!);
    const priceCentsPerKg = int(p, 'priceCentsPerKg', 1, MAX_PRICE)!;
    const sacks = int(p, 'sacks', 0, 10_000, false);
    const mode = p['mode'] == null ? 'delivered' : oneOf(p, 'mode', ['delivered', 'pickup'] as const);
    if (p['setFarmerPrice'] != null && typeof p['setFarmerPrice'] !== 'boolean') fail('bad_input', 'setFarmerPrice');

    const m = moistureDeduction(moistureTenths);
    if (m.reject) fail('moisture_reject');
    const deductionG = deductionGrams(grossG, m.bp);
    const netG = grossG - deductionG;
    const amountCents = amountFor(netG, priceCentsPerKg);

    // Advance taken off: all that is owed on "repay from sales" advances, up to the amount,
    // unless a smaller amount was chosen on the read-back.
    const open = openAdvancesFor(state, 'farmer', farmer.id, 'sales', cmd.at);
    const owed = open.reduce((s, b) => s + b.balanceCents, 0);
    const maxDeduct = Math.min(owed, amountCents);
    const asked = int(p, 'advanceDeductCents', 0, MAX_CENTS, false);
    const advanceDeductedCents = asked == null ? maxDeduct : Math.min(asked, maxDeduct);
    const cashPaidCents = amountCents - advanceDeductedCents;

    let haulerId: string | null = null;
    let haulCents = 0;
    const hid = id(p, 'haulerId', false);
    // Hauling is paid only when the business picks the copra up.
    if (hid && mode !== 'pickup') fail('bad_input', 'haulerId');
    if (hid) {
      const hauler = state.worker.find((w) => w.id === hid && w.kind === 'hauler') ?? fail('not_found', 'hauler');
      if (isRemoved(hauler, cmd.at)) fail('removed', 'hauler');
      const rate = acceptedRateAt(state, hauler.id, cmd.at) ?? fail('rate_not_accepted');
      haulerId = hauler.id;
      haulCents = haulPay(grossG, rate.rateCents);
    }

    const row: Purchase = {
      id: cmd.id,
      ticketNo,
      farmerId: farmer.id,
      mode,
      sacks,
      grossG,
      moistureTenths,
      deductionBp: m.bp,
      deductionG,
      netG,
      priceCentsPerKg,
      amountCents,
      advanceDeductedCents,
      cashPaidCents,
      paidBy: actor.userId,
      haulerId,
      haulCents,
      createdBy: actor.userId,
      createdAt: cmd.at,
      syncedAt: serverNow,
      ...voidFields(),
    };
    const changes: Change[] = [{ table: 'purchase', op: 'insert', row: { ...row } }];
    // A price changed on the Buy screen becomes this farmer's price for next time.
    if (p['setFarmerPrice'] === true && priceFor(state, farmer.id, mode, cmd.at)?.centsPerKg !== priceCentsPerKg) {
      changes.push(farmerPriceRow(cmd, ':p', farmer.id, mode, priceCentsPerKg, actor));
    }
    if (cashPaidCents > 0) {
      changes.push(
        money(cmd, ':m', { category: 'farmer_payment', amountCents: cashPaidCents, fromHolder: actor.userId, toHolder: null, linkType: 'purchase', linkId: cmd.id, note: null }, actor, serverNow),
      );
    }
    splitDeduction(open, advanceDeductedCents).forEach((s, i) => {
      const r: AdvanceRepayment = {
        id: `${cmd.id}:r${i}`,
        advanceId: s.advanceId,
        amountCents: s.amountCents,
        purchaseId: cmd.id,
        moneyEntryId: null,
        date: cmd.at,
        createdBy: actor.userId,
        createdAt: cmd.at,
        ...voidFields(),
      };
      changes.push({ table: 'advance_repayment', op: 'insert', row: { ...r } });
    });
    return changes;
  },

  delivery_plan(state, cmd, p, actor, serverNow) {
    const ticketNo = text(p, 'ticketNo', 20)!;
    if (!ticketOk(ticketNo)) fail('bad_input', 'ticketNo');
    if (state.delivery.some((x) => x.ticketNo === ticketNo && x.id !== cmd.id)) fail('duplicate_ticket');
    const buyer = state.buyer.find((b) => b.id === id(p, 'buyerId')) ?? fail('not_found', 'buyer');
    const plannedDate = text(p, 'plannedDate', 10)!;
    if (!isDateString(plannedDate)) fail('bad_input', 'plannedDate');
    const targetKg = int(p, 'targetKg', 1, MAX_KG, false);
    return [
      {
        table: 'delivery',
        op: 'insert',
        row: emptyDelivery(cmd, actor, serverNow, {
          ticketNo,
          buyerId: buyer.id,
          status: 'planned',
          plannedDate,
          targetKg,
          truck: text(p, 'truck', 40, false),
        }),
      },
      // The loaders see this truck on the site tablet, with nothing more to type.
      loadingJobRow(cmd, actor, { date: plannedDate, description: buyer.name, deliveryId: cmd.id, targetKg, sacks: null }),
    ];
  },

  delivery_load(state, cmd, p, actor, serverNow) {
    const loadedG = kgToG(num(p, 'loadedKg', 0.1, MAX_KG)!);
    const sacks = int(p, 'sacks', 0, 10_000, false);
    const haulingCents = int(p, 'haulingCents', 0, MAX_CENTS, false) ?? 0;
    const truck = text(p, 'truck', 40, false);
    const planned = id(p, 'deliveryId', false);
    const changes: Change[] = [];
    let deliveryId: string;
    const loadFields = { status: 'loaded', loadedG, sacks, loadedAt: cmd.at, loadedBy: actor.userId, haulingCents };
    if (planned) {
      const d = state.delivery.find((x) => x.id === planned && !x.voidedAt) ?? fail('not_found', 'delivery');
      if (d.status !== 'planned') fail('wrong_state');
      deliveryId = d.id;
      changes.push({ table: 'delivery', op: 'update', row: { id: d.id, ...loadFields, ...(truck ? { truck } : {}) } });
    } else {
      const ticketNo = text(p, 'ticketNo', 20)!;
      if (!ticketOk(ticketNo)) fail('bad_input', 'ticketNo');
      if (state.delivery.some((x) => x.ticketNo === ticketNo && x.id !== cmd.id)) fail('duplicate_ticket');
      const buyer = state.buyer.find((b) => b.id === id(p, 'buyerId')) ?? fail('not_found', 'buyer');
      deliveryId = cmd.id;
      changes.push({
        table: 'delivery',
        op: 'insert',
        row: { ...emptyDelivery(cmd, actor, serverNow, { ticketNo, buyerId: buyer.id, truck }), ...loadFields },
      });
      changes.push(loadingJobRow(cmd, actor, { date: manilaDate(cmd.at), description: buyer.name, deliveryId: cmd.id, targetKg: null, sacks }));
    }
    if (haulingCents > 0) {
      changes.push(money(cmd, ':h', { category: 'hauling', amountCents: haulingCents, fromHolder: actor.userId, toHolder: null, linkType: 'delivery', linkId: deliveryId, note: null }, actor, serverNow));
    }
    return changes;
  },

  delivery_settle(state, cmd, p, actor, serverNow) {
    const d = state.delivery.find((x) => x.id === id(p, 'deliveryId') && !x.voidedAt) ?? fail('not_found', 'delivery');
    if (d.status !== 'loaded') fail('wrong_state');
    const buyerGrossG = kgToG(num(p, 'buyerGrossKg', 0.1, MAX_KG)!);
    const buyerMoistureTenths = pctToTenths(num(p, 'buyerMoisturePct', 0, 100)!);
    const priceCentsPerKg = int(p, 'priceCentsPerKg', 1, MAX_PRICE)!;
    const receivedCents = int(p, 'receivedCents', 0, MAX_CENTS)!;
    const m = moistureDeduction(buyerMoistureTenths);
    if (m.reject) fail('moisture_reject');
    const buyerNetG = buyerGrossG - deductionGrams(buyerGrossG, m.bp);
    const expectedCents = amountFor(buyerNetG, priceCentsPerKg);
    const changes: Change[] = [
      {
        table: 'delivery',
        op: 'update',
        row: {
          id: d.id,
          status: 'settled',
          buyerGrossG,
          buyerMoistureTenths,
          buyerDeductionBp: m.bp,
          buyerNetG,
          priceCentsPerKg,
          expectedCents,
          receivedCents,
          receivedBy: actor.userId,
          settledAt: cmd.at,
          settledBy: actor.userId,
        },
      },
    ];
    if (receivedCents > 0) {
      changes.push(money(cmd, ':s', { category: 'sale_payment', amountCents: receivedCents, fromHolder: null, toHolder: actor.userId, linkType: 'delivery', linkId: d.id, note: null }, actor, serverNow));
    }
    if (sellPrice(state, d.buyerId)?.centsPerKg !== priceCentsPerKg) {
      changes.push({
        table: 'price_change',
        op: 'insert',
        row: { id: cmd.id + ':p', type: 'sell', buyerId: d.buyerId, farmerId: null, mode: null, centsPerKg: priceCentsPerKg, effectiveAt: cmd.at, changedBy: actor.userId, requestId: null, createdAt: cmd.at },
      });
    }
    return changes;
  },

  cash_out(state, cmd, p, actor, serverNow) {
    const category = oneOf(p, 'category', CASH_OUT_CATEGORIES);
    if (category === 'owner_withdrawal') requireOwner(actor);
    const amountCents = int(p, 'amountCents', 1, MAX_CENTS)!;
    let toHolder: string | null = null;
    if (category === 'give_cash') {
      toHolder = activeUser(state, id(p, 'toHolder')!).id;
      if (toHolder === actor.userId) fail('bad_input', 'toHolder');
    }
    return [money(cmd, '', { category, amountCents, fromHolder: actor.userId, toHolder, linkType: null, linkId: null, note: text(p, 'note', 200, false) }, actor, serverNow)];
  },

  cash_in(state, cmd, p, actor, serverNow) {
    requireOwner(actor);
    oneOf(p, 'category', ['capital_in'] as const);
    const amountCents = int(p, 'amountCents', 1, MAX_CENTS)!;
    return [money(cmd, '', { category: 'capital_in', amountCents, fromHolder: null, toHolder: actor.userId, linkType: null, linkId: null, note: text(p, 'note', 200, false) }, actor, serverNow)];
  },

  cash_count(state, cmd, p, actor, serverNow) {
    const countedCents = int(p, 'countedCents', 0, MAX_CENTS)!;
    return [
      {
        table: 'cash_count',
        op: 'insert',
        row: {
          id: cmd.id,
          holderId: actor.userId,
          countedCents,
          expectedCents: holderBalance(state.money_entry, actor.userId, cmd.at),
          countedAt: cmd.at,
          createdBy: actor.userId,
          syncedAt: serverNow,
        },
      },
    ];
  },

  pay_worker(state, cmd, p, actor, serverNow) {
    const worker = state.worker.find((w) => w.id === id(p, 'workerId')) ?? fail('not_found', 'worker');
    // Pay what is due so far: hauling pay, or days logged on the site tablet × the accepted rate.
    // The weekly pay sheet (pay_week) is the usual way; this pays any amount up to what is due.
    const due = workerPay(state, cmd.at).find((w) => w.worker.id === worker.id)?.dueCents ?? 0;
    const grossCents = int(p, 'grossCents', 1, MAX_CENTS)!;
    if (grossCents > due) fail('too_much');
    const note: string | null = null;
    const open = openAdvancesFor(state, 'worker', worker.id, 'pay', cmd.at);
    const owed = open.reduce((s, b) => s + b.balanceCents, 0);
    const asked = int(p, 'advanceDeductCents', 0, MAX_CENTS, false);
    const deduct = Math.min(asked ?? owed, owed, grossCents);
    const changes: Change[] = [
      money(cmd, '', { category: 'worker_pay', amountCents: grossCents - deduct, fromHolder: actor.userId, toHolder: null, linkType: 'worker', linkId: worker.id, note }, actor, serverNow),
    ];
    splitDeduction(open, deduct).forEach((s, i) => {
      const r: AdvanceRepayment = {
        id: `${cmd.id}:r${i}`,
        advanceId: s.advanceId,
        amountCents: s.amountCents,
        purchaseId: null,
        moneyEntryId: cmd.id,
        date: cmd.at,
        createdBy: actor.userId,
        createdAt: cmd.at,
        ...voidFields(),
      };
      changes.push({ table: 'advance_repayment', op: 'insert', row: { ...r } });
    });
    return changes;
  },

  set_buy_price(state, cmd, p, actor) {
    const centsPerKg = int(p, 'centsPerKg', 1, MAX_PRICE)!;
    if (actor.role === 'owner') {
      return [
        {
          table: 'price_change',
          op: 'insert',
          row: { id: cmd.id, type: 'buy', buyerId: null, farmerId: null, mode: null, centsPerKg, effectiveAt: cmd.at, changedBy: actor.userId, requestId: null, createdAt: cmd.at },
        },
      ];
    }
    const req: ApprovalRequest = {
      id: cmd.id,
      type: 'buy_price',
      refId: null,
      centsPerKg,
      note: text(p, 'note', 200, false),
      status: 'pending',
      requestedBy: actor.userId,
      requestedAt: cmd.at,
      decidedBy: null,
      decidedAt: null,
    };
    return [{ table: 'request', op: 'insert', row: { ...req } }];
  },

  decide_request(state, cmd, p, actor) {
    requireOwner(actor);
    const req = state.request.find((r) => r.id === id(p, 'requestId')) ?? fail('not_found', 'request');
    if (req.status !== 'pending') fail('wrong_state');
    const approve = p['approve'] === true;
    if (p['approve'] !== true && p['approve'] !== false) fail('bad_input', 'approve');
    const note = text(p, 'note', 200, false);
    const changes: Change[] = [
      { table: 'request', op: 'update', row: { id: req.id, status: approve ? 'approved' : 'declined', decidedBy: actor.userId, decidedAt: cmd.at } },
    ];
    if (req.type === 'buy_price' && approve) {
      changes.push({
        table: 'price_change',
        op: 'insert',
        row: { id: cmd.id + ':p', type: 'buy', buyerId: null, farmerId: null, mode: null, centsPerKg: req.centsPerKg, effectiveAt: cmd.at, changedBy: actor.userId, requestId: req.id, createdAt: cmd.at },
      });
    }
    if (req.type === 'advance' && req.refId) {
      const adv = state.advance.find((a) => a.id === req.refId) ?? fail('not_found', 'advance');
      if (adv.status !== 'requested' || adv.voidedAt) fail('wrong_state');
      // The owner can set the interest when approving, so the manager can take the borrower's signature on those terms.
      const terms = approve ? interestTerms(p) : { interestType: 'none' as InterestType, interestRateBp: 0 };
      changes.push({
        table: 'advance',
        op: 'update',
        row: { id: adv.id, status: approve ? 'approved' : 'declined', decidedBy: actor.userId, decidedAt: cmd.at, decisionNote: note, ...terms },
      });
    }
    if (req.type === 'pay_adjust' && req.refId) {
      const adj = state.pay_adjustment.find((a) => a.id === req.refId) ?? fail('not_found', 'pay_adjustment');
      if (adj.status !== 'pending' || adj.voidedAt) fail('wrong_state');
      changes.push({ table: 'pay_adjustment', op: 'update', row: { id: adj.id, status: approve ? 'approved' : 'declined', decidedBy: actor.userId, decidedAt: cmd.at } });
    }
    if (req.type === 'worker_rate' && req.refId) {
      const rate = state.worker_rate.find((r) => r.id === req.refId) ?? fail('not_found', 'rate');
      if (rate.status !== 'pending') fail('wrong_state');
      changes.push({ table: 'worker_rate', op: 'update', row: { id: rate.id, status: approve ? 'offered' : 'declined', decidedBy: actor.userId } });
    }
    return changes;
  },

  advance_create(state, cmd, p, actor, serverNow) {
    const partyType = oneOf(p, 'partyType', ['farmer', 'worker'] as const);
    const partyId = id(p, 'partyId')!;
    const party = partyType === 'farmer' ? state.farmer.find((f) => f.id === partyId) : state.worker.find((w) => w.id === partyId);
    if (!party) fail('not_found', 'party');
    if (isRemoved(party!, cmd.at)) fail('removed', 'party');
    const repayment = oneOf(p, 'repayment', partyType === 'farmer' ? (['sales', 'cash'] as const) : (['pay', 'cash'] as const));
    const dueDate = text(p, 'dueDate', 10)!;
    if (!isDateString(dueDate) || dueDate < manilaDate(cmd.at)) fail('bad_input', 'dueDate');
    const owner = actor.role === 'owner';
    const row: Advance = {
      id: cmd.id,
      partyType,
      partyId,
      amountCents: int(p, 'amountCents', 1, MAX_CENTS)!,
      purpose: text(p, 'purpose', 200, false),
      dueDate,
      repayment,
      status: owner ? 'approved' : 'requested',
      requestedBy: actor.userId,
      requestedAt: cmd.at,
      decidedBy: owner ? actor.userId : null,
      decidedAt: owner ? cmd.at : null,
      decisionNote: null,
      givenBy: null,
      termsText: null,
      borrowerSignature: null,
      ownerSignature: null,
      signedBy: null,
      signedAt: null,
      signedDevice: null,
      docHash: null,
      interestType: 'none',
      interestRateBp: 0,
      interestStart: null,
      interestCents: 0,
      createdAt: cmd.at,
      syncedAt: serverNow,
      ...voidFields(),
    };
    const changes: Change[] = [{ table: 'advance', op: 'insert', row: { ...row } }];
    if (!owner) {
      const req: ApprovalRequest = {
        id: cmd.id + ':q',
        type: 'advance',
        refId: cmd.id,
        centsPerKg: null,
        note: null,
        status: 'pending',
        requestedBy: actor.userId,
        requestedAt: cmd.at,
        decidedBy: null,
        decidedAt: null,
      };
      changes.push({ table: 'request', op: 'insert', row: { ...req } });
    }
    return changes;
  },

  advance_sign(state, cmd, p, actor, serverNow) {
    // An owner signs with the borrower. The manager can too, once an owner has approved it: the owner's
    // approval is the owner's side, the interest is what the owner set when approving, and only the
    // borrower signs. The cash then comes out of the manager's hands.
    if (actor.role !== 'owner' && actor.role !== 'manager') fail('not_allowed');
    const byManager = actor.role === 'manager';
    const adv = state.advance.find((a) => a.id === id(p, 'advanceId') && !a.voidedAt) ?? fail('not_found', 'advance');
    if (adv.status !== 'approved') fail('wrong_state');
    if (byManager && !state.app_user.some((u) => u.id === adv.decidedBy && u.role === 'owner')) fail('not_allowed', 'no_owner_approval');
    if (byManager && p['ownerSignature'] != null) fail('bad_input', 'ownerSignature');
    // Interest is optional and set by the owner, here or when approving, before anyone signs. It must be on the signed terms.
    const set = byManager ? { interestType: adv.interestType, interestRateBp: adv.interestRateBp } : interestTerms(p);
    if (byManager && p['interestType'] != null && (p['interestType'] !== set.interestType || (set.interestType !== 'none' && p['interestRateBp'] !== set.interestRateBp))) {
      fail('bad_input', 'interest');
    }
    const interestType: InterestType = set.interestType;
    const interestRateBp = set.interestRateBp;
    const today = manilaDate(cmd.at);
    let interestStart: string | null = null;
    if (interestType !== 'none') {
      interestStart = p['interestStart'] == null || byManager ? today : text(p, 'interestStart', 10)!;
      if (!isDateString(interestStart) || interestStart < today || interestStart > adv.dueDate) fail('bad_input', 'interestStart');
    }
    const interestCents = interestStart ? interestFor(adv.amountCents, { type: interestType, rateBp: interestRateBp, start: interestStart, due: adv.dueDate }) : 0;
    const termsText = text(p, 'termsText', 5000)!;
    // The written terms have to show the total due, so what was signed and what is collected agree.
    if (!termsText.includes(formatPesos(adv.amountCents + interestCents))) fail('bad_input', 'termsText');
    return [
      {
        table: 'advance',
        op: 'update',
        row: {
          id: adv.id,
          status: 'active',
          givenBy: actor.userId,
          termsText,
          interestType,
          interestRateBp,
          interestStart,
          interestCents,
          borrowerSignature: signature(p, 'borrowerSignature'),
          ownerSignature: byManager ? null : signature(p, 'ownerSignature'),
          signedBy: actor.userId,
          signedAt: cmd.at,
          signedDevice: actor.deviceCode,
        },
      },
      money(
        cmd,
        ':m',
        { category: adv.partyType === 'farmer' ? 'farmer_advance' : 'worker_advance', amountCents: adv.amountCents, fromHolder: actor.userId, toHolder: null, linkType: 'advance', linkId: adv.id, note: null },
        actor,
        serverNow,
      ),
    ];
  },

  advance_repay_cash(state, cmd, p, actor, serverNow) {
    const advId = id(p, 'advanceId')!;
    const adv = state.advance.find((a) => a.id === advId && !a.voidedAt) ?? fail('not_found', 'advance');
    if (adv.status !== 'active') fail('wrong_state');
    const repaid = live(state.advance_repayment).filter((r) => r.advanceId === adv.id).reduce((s, r) => s + r.amountCents, 0);
    const amountCents = int(p, 'amountCents', 1, MAX_CENTS)!;
    if (amountCents > totalDue(adv) - repaid) fail('too_much');
    const r: AdvanceRepayment = {
      id: cmd.id + ':r0',
      advanceId: adv.id,
      amountCents,
      purchaseId: null,
      moneyEntryId: cmd.id,
      date: cmd.at,
      createdBy: actor.userId,
      createdAt: cmd.at,
      ...voidFields(),
    };
    return [
      money(cmd, '', { category: 'advance_repaid', amountCents, fromHolder: null, toHolder: actor.userId, linkType: 'advance', linkId: adv.id, note: null }, actor, serverNow),
      { table: 'advance_repayment', op: 'insert', row: { ...r } },
    ];
  },

  void(state, cmd, p, actor) {
    const target = oneOf(p, 'target', ['purchase', 'delivery', 'money_entry', 'advance', 'time_log', 'loading_job', 'payslip', 'drying', 'stock_count'] as const);
    const targetId = id(p, 'targetId')!;
    const reason = text(p, 'reason', 200)!;
    const rows = state[target] as Array<{ id: string; createdBy: string; createdAt: string; voidedAt: string | null }>;
    const row = rows.find((r) => r.id === targetId) ?? fail('not_found', target);
    if (row.voidedAt) fail('wrong_state');
    // The person who made an entry can mark it a mistake the same day; owners any time.
    // The manager fixes loaders' taps and loading jobs, which the tablet made.
    // Purchases, sales, cash, advances, pay and the rest are owners' only (Jomz: "Those are critical
    // transactions, ensure only owner has it"). The manager still fixes loaders' taps and loading jobs.
    const managerFix = actor.role === 'manager' && (target === 'time_log' || target === 'loading_job');
    if (actor.role !== 'owner' && !managerFix) fail('not_allowed');
    if (target === 'time_log') {
      const log = row as unknown as TimeLog;
      if (dayPaid(state, log.workerId, manilaDate(log.at))) fail('week_paid');
    }
    const v = { voidedAt: cmd.at, voidedBy: actor.userId, voidReason: reason };
    const changes: Change[] = [{ table: target, op: 'update', row: { id: targetId, ...v } }];
    const entries = live(state.money_entry);
    if (target === 'money_entry') {
      const e = row as unknown as MoneyEntry;
      // A cash payback can go on its own (its repayment goes with it); other linked entries go with their purchase, delivery, advance or payslip.
      const cashPayback = e.linkType === 'advance' && e.category === 'advance_repaid';
      if (e.linkType && e.linkType !== 'worker' && e.linkType !== 'shareholder' && !cashPayback) fail('wrong_state', 'linked');
      for (const r of live(state.advance_repayment).filter((r) => r.moneyEntryId === targetId)) {
        changes.push({ table: 'advance_repayment', op: 'update', row: { id: r.id, ...v } });
      }
    }
    if (target === 'purchase') {
      if (!stockSummary(state).wentNegative && stockSummary({ ...state, purchase: state.purchase.filter((x) => x.id !== targetId) }).wentNegative) fail('copra_on_truck');
      for (const e of entries.filter((e) => e.linkType === 'purchase' && e.linkId === targetId)) changes.push({ table: 'money_entry', op: 'update', row: { id: e.id, ...v } });
      for (const r of live(state.advance_repayment).filter((r) => r.purchaseId === targetId)) changes.push({ table: 'advance_repayment', op: 'update', row: { id: r.id, ...v } });
    }
    if (target === 'delivery') {
      for (const e of entries.filter((e) => e.linkType === 'delivery' && e.linkId === targetId)) changes.push({ table: 'money_entry', op: 'update', row: { id: e.id, ...v } });
    }
    if (target === 'payslip') {
      for (const e of entries.filter((e) => e.linkType === 'payslip' && e.linkId === targetId)) changes.push({ table: 'money_entry', op: 'update', row: { id: e.id, ...v } });
      for (const r of live(state.advance_repayment).filter((r) => r.moneyEntryId === targetId)) changes.push({ table: 'advance_repayment', op: 'update', row: { id: r.id, ...v } });
    }
    if (target === 'advance') {
      if (live(state.advance_repayment).some((r) => r.advanceId === targetId)) fail('wrong_state', 'has_repayments');
      for (const e of entries.filter((e) => e.linkType === 'advance' && e.linkId === targetId)) changes.push({ table: 'money_entry', op: 'update', row: { id: e.id, ...v } });
      for (const r of state.request.filter((r) => r.refId === targetId && r.status === 'pending')) {
        changes.push({ table: 'request', op: 'update', row: { id: r.id, status: 'declined', decidedBy: actor.userId, decidedAt: cmd.at } });
      }
    }
    return changes;
  },

  // ---- shareholders ---------------------------------------------------------
  // Owners only. Shares are set as a whole plan, so percents always add up to
  // 100%. A plan starts when it is saved and never changes past trucks.

  add_shareholder(state, cmd, p, actor) {
    requireOwner(actor);
    const name = text(p, 'name', 80)!;
    if (state.shareholder.some((h) => h.name.trim().toLowerCase() === name.trim().toLowerCase())) fail('bad_input', 'name_taken');
    return [{ table: 'shareholder', op: 'insert', row: { id: cmd.id, name, createdBy: actor.userId, createdAt: cmd.at } }];
  },

  set_shares(state, cmd, p, actor) {
    requireOwner(actor);
    const lines = Array.isArray(p['lines']) ? (p['lines'] as unknown[]) : fail('bad_input', 'lines');
    if (lines.length > 50) fail('bad_input', 'lines');
    const seen = new Set<string>();
    let bpTotal = 0;
    const changes: Change[] = lines.map((raw, i) => {
      const l = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : fail('bad_input', 'lines');
      const shareholderId = id(l, 'shareholderId')!;
      if (!state.shareholder.some((h) => h.id === shareholderId)) fail('not_found', 'shareholder');
      if (seen.has(shareholderId)) fail('bad_input', 'twice');
      seen.add(shareholderId);
      const kind = oneOf(l, 'kind', ['percent', 'fixed'] as const);
      const percentBp = kind === 'percent' ? int(l, 'percentBp', 1, 10000)! : null;
      const fixedCents = kind === 'fixed' ? int(l, 'fixedCents', 1, MAX_CENTS)! : null;
      bpTotal += percentBp ?? 0;
      return {
        table: 'share_rule',
        op: 'insert',
        row: { id: `${cmd.id}:s${String(i).padStart(2, '0')}`, planId: cmd.id, shareholderId, kind, percentBp, fixedCents, effectiveAt: cmd.at, setBy: actor.userId, createdAt: cmd.at },
      } satisfies Change;
    });
    if (bpTotal !== 0 && bpTotal !== 10000) fail('bad_input', 'percent_total');
    // A plan needs at least one share; someone left out gets nothing from the trucks settled after it.
    if (!changes.length) fail('bad_input', 'lines');
    return changes;
  },

  share_choice(state, cmd, p, actor) {
    requireOwner(actor);
    const d = live(state.delivery).find((x) => x.id === id(p, 'deliveryId')) ?? fail('not_found', 'delivery');
    if (d.status !== 'settled') fail('wrong_state');
    const payFixed = p['payFixed'] === true ? 1 : p['payFixed'] === false ? 0 : fail('bad_input', 'payFixed');
    return [{ table: 'share_choice', op: 'insert', row: { id: cmd.id, deliveryId: d.id, payFixed, decidedBy: actor.userId, decidedAt: cmd.at } }];
  },

  share_payout(state, cmd, p, actor, serverNow) {
    requireOwner(actor);
    const h = state.shareholder.find((x) => x.id === id(p, 'shareholderId')) ?? fail('not_found', 'shareholder');
    const amountCents = int(p, 'amountCents', 1, MAX_CENTS)!;
    if (amountCents > shareholderOwed(state, h.id)) fail('too_much');
    return [money(cmd, '', { category: 'share_payout', amountCents, fromHolder: actor.userId, toHolder: null, linkType: 'shareholder', linkId: h.id, note: text(p, 'note', 200, false) }, actor, serverNow)];
  },

  // ---- owners erase an entry -------------------------------------------------
  // Jomz: "no trace at all". Unlike void (a same-day "Mistake", kept on
  // record), erase takes the rows out of the books for good, with everything
  // that hangs on them, so cash, stock, advances, pay and profit are as if the
  // entry was never made. Children go before parents (the database checks links).

  erase(state, cmd, p, actor) {
    requireOwner(actor);
    const target = oneOf(p, 'target', ['purchase', 'delivery', 'money_entry', 'advance', 'payslip', 'pay_adjustment'] as const);
    const targetId = id(p, 'targetId')!;
    // A reason is needed: the deletion log keeps it with who, when and what.
    const reason = (text(p, 'reason', 200) ?? '').trim() || fail('bad_input', 'reason');
    const rows = state[target] as unknown as Array<{ id: string }>;
    const row = rows.find((r) => r.id === targetId) ?? fail('not_found', target);
    const gone: Change[] = [];
    const del = (table: TableName, rid: string) => gone.push({ table, op: 'delete', row: { id: rid } });
    const linked = (type: MoneyEntry['linkType'], lid: string) => state.money_entry.filter((e) => e.linkType === type && e.linkId === lid);
    const repaymentsOf = (moneyEntryId: string) => state.advance_repayment.filter((r) => r.moneyEntryId === moneyEntryId);
    const updates: Change[] = [];
    if (target === 'purchase') {
      // Copra already loaded onto a truck can't lose its purchase: the books would show more sold than bought.
      if (!stockSummary(state).wentNegative && stockSummary({ ...state, purchase: state.purchase.filter((x) => x.id !== targetId) }).wentNegative) fail('copra_on_truck');
      for (const r of state.advance_repayment.filter((r) => r.purchaseId === targetId)) del('advance_repayment', r.id);
      for (const e of linked('purchase', targetId)) del('money_entry', e.id);
    }
    if (target === 'delivery') {
      for (const e of linked('delivery', targetId)) del('money_entry', e.id);
      for (const c of state.share_choice.filter((c) => c.deliveryId === targetId)) del('share_choice', c.id);
      // Loading work on that truck stays (it is the loaders' pay) but no longer points at it.
      for (const j of state.loading_job.filter((j) => j.deliveryId === targetId)) updates.push({ table: 'loading_job', op: 'update', row: { id: j.id, deliveryId: null } });
    }
    if (target === 'money_entry') {
      const e = row as unknown as MoneyEntry;
      const cashPayback = e.linkType === 'advance' && e.category === 'advance_repaid';
      const truckTrucking = e.linkType === 'delivery' && e.category === 'hauling';
      if (e.linkType && e.linkType !== 'worker' && e.linkType !== 'shareholder' && !cashPayback && !truckTrucking) fail('wrong_state', 'linked');
      for (const r of repaymentsOf(targetId)) del('advance_repayment', r.id);
      if (truckTrucking) {
        // The truck's trucking cost is what its profit uses, so it goes too.
        const d = state.delivery.find((x) => x.id === e.linkId);
        if (d) updates.push({ table: 'delivery', op: 'update', row: { id: d.id, haulingCents: Math.max(0, d.haulingCents - e.amountCents) } });
      }
    }
    if (target === 'advance') {
      if (state.advance_repayment.some((r) => r.advanceId === targetId)) fail('wrong_state', 'has_repayments');
      for (const e of linked('advance', targetId)) del('money_entry', e.id);
      for (const r of state.request.filter((r) => r.refId === targetId)) del('request', r.id);
    }
    if (target === 'payslip') {
      for (const r of repaymentsOf(targetId)) del('advance_repayment', r.id);
      for (const e of linked('payslip', targetId)) del('money_entry', e.id);
    }
    if (target === 'pay_adjustment') {
      const a = row as unknown as PayAdjustment;
      if (dayPaid(state, a.workerId, a.date)) fail('week_paid');
      for (const r of state.request.filter((r) => r.refId === targetId)) del('request', r.id);
    }
    del(target, targetId);
    const log: DeletionLog = { id: cmd.id, tableName: target, ...erasedSummary(state, target, row), reason, deletedBy: actor.userId, deletedAt: cmd.at };
    return [...updates, ...gone, { table: 'deletion_log', op: 'insert', row: { ...log } }];
  },

  // ---- removing people ------------------------------------------------------
  // Nothing is erased: the person is only taken off lists, pickers and the
  // tablet. Their records stay in every report, and the command log and audit
  // log keep who removed or brought them back, and when.

  remove_farmer(state, cmd, p, actor, serverNow) {
    requireOwner(actor);
    const farmer = state.farmer.find((f) => f.id === id(p, 'farmerId')) ?? fail('not_found', 'farmer');
    if (farmer.removedAt) fail('wrong_state', 'removed');
    const block = farmerRemoveBlock(state, farmer.id, serverNow ?? cmd.at);
    if (block) fail(block);
    return [{ table: 'farmer', op: 'update', row: { id: farmer.id, removedAt: cmd.at, removedBy: actor.userId } }];
  },

  restore_farmer(state, cmd, p, actor) {
    requireOwner(actor);
    const farmer = state.farmer.find((f) => f.id === id(p, 'farmerId')) ?? fail('not_found', 'farmer');
    if (!farmer.removedAt) fail('wrong_state', 'not_removed');
    return [{ table: 'farmer', op: 'update', row: { id: farmer.id, removedAt: null, removedBy: null } }];
  },

  remove_worker(state, cmd, p, actor, serverNow) {
    // The manager adds workers, so the manager can remove them too.
    if (actor.role !== 'owner' && actor.role !== 'manager') fail('not_allowed');
    const worker = state.worker.find((w) => w.id === id(p, 'workerId')) ?? fail('not_found', 'worker');
    if (worker.removedAt) fail('wrong_state', 'removed');
    const block = workerRemoveBlock(state, worker.id, serverNow ?? cmd.at);
    if (block) fail(block);
    return [{ table: 'worker', op: 'update', row: { id: worker.id, removedAt: cmd.at, removedBy: actor.userId } }];
  },

  /**
   * Extra pay for a loader on one day, with the reason. An owner's counts at
   * once; the manager's waits for an owner. The amount is what the person
   * typed; the app suggests rate × actual ÷ estimate − rate when both are known.
   */
  pay_adjust(state, cmd, p, actor) {
    if (actor.role !== 'owner' && actor.role !== 'manager') fail('not_allowed');
    const worker = state.worker.find((w) => w.id === id(p, 'workerId') && w.kind === 'loader') ?? fail('not_found', 'worker');
    const date = typeof p['date'] === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p['date']) ? p['date'] : fail('bad_input', 'date');
    if (date > manilaDate(cmd.at)) fail('bad_input', 'date');
    const amountCents = int(p, 'amountCents', 1, 1_000_000)!;
    const reason = text(p, 'reason', 200)!;
    if (reason.length < 3) fail('bad_input', 'reason');
    const estimateKg = int(p, 'estimateKg', 1, MAX_KG, false);
    const actualKg = int(p, 'actualKg', 1, MAX_KG, false);
    const owner = actor.role === 'owner';
    const row: PayAdjustment = {
      id: cmd.id,
      workerId: worker.id,
      date,
      amountCents,
      reason,
      estimateKg,
      actualKg,
      status: owner ? 'approved' : 'pending',
      createdBy: actor.userId,
      createdAt: cmd.at,
      decidedBy: owner ? actor.userId : null,
      decidedAt: owner ? cmd.at : null,
      voidedAt: null,
      voidedBy: null,
      voidReason: null,
    };
    const changes: Change[] = [{ table: 'pay_adjustment', op: 'insert', row: { ...row } }];
    if (!owner) {
      const req: ApprovalRequest = {
        id: cmd.id + ':q',
        type: 'pay_adjust',
        refId: row.id,
        centsPerKg: null,
        note: null,
        status: 'pending',
        requestedBy: actor.userId,
        requestedAt: cmd.at,
        decidedBy: null,
        decidedAt: null,
      };
      changes.push({ table: 'request', op: 'insert', row: { ...req } });
    }
    return changes;
  },

  restore_worker(state, cmd, p, actor) {
    if (actor.role !== 'owner' && actor.role !== 'manager') fail('not_allowed');
    const worker = state.worker.find((w) => w.id === id(p, 'workerId')) ?? fail('not_found', 'worker');
    if (!worker.removedAt) fail('wrong_state', 'not_removed');
    return [{ table: 'worker', op: 'update', row: { id: worker.id, removedAt: null, removedBy: null } }];
  },

  set_setting(state, cmd, p, actor) {
    requireOwner(actor);
    const key = oneOf(p, 'key', ['truckload_kg', 'target_gap_cents', 'default_haul_cents_per_kg', 'default_daily_cents', 'pay_week_start', 'large_expense_cents', 'cash_count_days'] as const satisfies readonly SettingKey[]);
    const value =
      key === 'pay_week_start' ? int(p, 'value', 1, 7)! : key === 'cash_count_days' ? int(p, 'value', 0, 60)! : int(p, 'value', 0, MAX_CENTS)!;
    const exists = state.setting.some((s) => s.key === key);
    return [{ table: 'setting', op: exists ? 'update' : 'insert', row: { key, value: String(value), updatedBy: actor.userId, updatedAt: cmd.at } }];
  },

  // ---- site tablet and loaders --------------------------------------------

  /** A loader's tap on the site tablet. The tablet checked the loader's PIN. */
  time_log(state, cmd, p, actor, serverNow) {
    const worker = loaderById(state, id(p, 'workerId')!);
    const type = oneOf(p, 'type', TIME_TYPES);
    // A removed loader can still tap out of a day they started before the remove.
    if (isRemoved(worker, cmd.at) && type !== 'out') fail('removed', 'worker');
    // A day is paid at the rate accepted before time in, so the rate comes first.
    if (type === 'in' && !acceptedRateAt(state, worker.id, cmd.at)) fail('rate_not_accepted');
    return [timeLogRow(cmd, '', worker.id, type, cmd.at, null, null, actor, serverNow)];
  },

  /** A loader marks a loading job done on the tablet. */
  loading_done(state, cmd, p, actor) {
    const worker = loaderById(state, id(p, 'workerId')!);
    if (isRemoved(worker, cmd.at)) fail('removed', 'worker');
    const job = state.loading_job.find((j) => j.id === id(p, 'jobId') && !j.voidedAt) ?? fail('not_found', 'job');
    if (state.loading_job_crew.some((c) => c.jobId === job.id && c.workerId === worker.id)) fail('wrong_state', 'already_done');
    return [{ table: 'loading_job_crew', op: 'insert', row: { id: cmd.id, jobId: job.id, workerId: worker.id, doneAt: cmd.at, createdBy: actor.userId, createdAt: cmd.at } }];
  },

  /** The manager or an owner sets up loading work that is not a truck (trucks come from deliveries). */
  loading_job_add(state, cmd, p, actor) {
    const today = manilaDate(cmd.at);
    const date = p['date'] == null ? today : text(p, 'date', 10)!;
    if (!isDateString(date) || Math.abs(Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) > 7 * 86400000) fail('bad_input', 'date');
    return [loadingJobRow(cmd, actor, { date, description: text(p, 'description', 80)!, deliveryId: null, targetKg: int(p, 'targetKg', 1, MAX_KG, false), sacks: int(p, 'sacks', 1, 10_000, false) })];
  },

  /** The manager or an owner adds a tap the loader missed, with the reason. */
  fix_time(state, cmd, p, actor, serverNow) {
    const worker = loaderById(state, id(p, 'workerId')!);
    const type = oneOf(p, 'type', TIME_TYPES);
    const date = text(p, 'date', 10)!;
    const time = text(p, 'time', 5)!;
    if (!isDateString(date)) fail('bad_input', 'date');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) fail('bad_input', 'time');
    const at = new Date(`${date}T${time}:00+08:00`).toISOString();
    if (Date.parse(at) > Date.parse(cmd.at)) fail('bad_input', 'time');
    if (Date.parse(cmd.at) - Date.parse(at) > 31 * 86400000) fail('bad_input', 'date');
    // Fixing a day from before the loader was removed is fine; a later day is not.
    if (isRemoved(worker, at) && type !== 'out') fail('removed', 'worker');
    if (dayPaid(state, worker.id, date)) fail('week_paid');
    if (type === 'in' && !acceptedRateAt(state, worker.id, at)) fail('rate_not_accepted');
    return [timeLogRow(cmd, '', worker.id, type, at, actor.userId, text(p, 'note', 200)!, actor, serverNow)];
  },

  /**
   * A tablet PIN, sent as a PBKDF2 hash made on the device (the PIN itself never leaves it).
   * 'staff': an owner or the manager sets their own tablet PIN on their phone.
   * 'loader': on the tablet, with the manager there, a loader picks a new PIN (first time or after forgetting).
   */
  set_pin(state, cmd, p, actor) {
    const kind = oneOf(p, 'kind', ['loader', 'staff'] as const);
    let pinId: string;
    let setBy: string;
    if (kind === 'staff') {
      if (actor.role === 'site') fail('not_allowed');
      pinId = actor.userId;
      setBy = actor.userId;
    } else {
      if (actor.role !== 'site') fail('not_allowed');
      setBy = staffAt(state, p, actor).userId;
      pinId = loaderById(state, id(p, 'workerId')!).id;
    }
    const salt = p['salt'];
    const hash = p['hash'];
    if (typeof salt !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(salt)) fail('bad_input', 'salt');
    if (typeof hash !== 'string' || !/^[A-Za-z0-9_-]{40,64}$/.test(hash)) fail('bad_input', 'hash');
    const exists = state.pin.some((x) => x.id === pinId);
    return [{ table: 'pin', op: exists ? 'update' : 'insert', row: { id: pinId, kind, salt, hash, setBy, setAt: cmd.at } }];
  },

  /** Pay one worker for one week from the pay sheet: what is due, minus advances repaid from pay. */
  pay_week(state, cmd, p, actor, serverNow) {
    const worker = state.worker.find((w) => w.id === id(p, 'workerId')) ?? fail('not_found', 'worker');
    const weekStart = text(p, 'weekStart', 10)!;
    if (!isDateString(weekStart) || weekStartFor(weekStart, setting(state, 'pay_week_start') || 1) !== weekStart) fail('bad_input', 'weekStart');
    if (weekStart > manilaDate(cmd.at)) fail('bad_input', 'weekStart');
    const row = paySheet(state, weekStart, cmd.at).find((r) => r.worker.id === worker.id);
    if (!row || row.dueCents <= 0) fail('nothing_due');
    const asked = int(p, 'advanceDeductCents', 0, MAX_CENTS, false);
    const advanceCents = Math.min(asked ?? row!.advanceDeductCents, row!.advanceDeductCents);
    const grossCents = row!.dueCents;
    const netCents = grossCents - advanceCents;
    const slip: Payslip = {
      id: cmd.id,
      workerId: worker.id,
      weekStart,
      weekEnd: addDays(weekStart, 6),
      days: row!.days.length,
      hauledG: row!.hauledG,
      grossCents,
      advanceCents,
      netCents,
      paidBy: actor.userId,
      createdBy: actor.userId,
      createdAt: cmd.at,
      syncedAt: serverNow,
      ...voidFields(),
    };
    const changes: Change[] = [{ table: 'payslip', op: 'insert', row: { ...slip } }];
    if (netCents > 0) {
      changes.push(money(cmd, ':m', { category: 'worker_pay', amountCents: netCents, fromHolder: actor.userId, toHolder: null, linkType: 'payslip', linkId: cmd.id, note: null }, actor, serverNow));
    }
    const open = openAdvancesFor(state, 'worker', worker.id, 'pay', cmd.at);
    splitDeduction(open, advanceCents).forEach((sp, i) => {
      const r: AdvanceRepayment = {
        id: `${cmd.id}:r${i}`,
        advanceId: sp.advanceId,
        amountCents: sp.amountCents,
        purchaseId: null,
        moneyEntryId: cmd.id,
        date: cmd.at,
        createdBy: actor.userId,
        createdAt: cmd.at,
        ...voidFields(),
      };
      changes.push({ table: 'advance_repayment', op: 'insert', row: { ...r } });
    });
    return changes;
  },

  // ---- drying and stock counts ---------------------------------------------

  /** Copra goes into the dryer. Nothing changes in the stock until it is done. */
  drying_start(state, cmd, p, actor, serverNow) {
    const inG = kgToG(num(p, 'inKg', 0.1, MAX_KG)!);
    // Moisture going in: typed, or the average of the copra in the bodega.
    const typed = num(p, 'moisturePct', 0, 100, false);
    const inMoistureTenths = typed != null ? pctToTenths(typed) : stockSummary(state).avgMoistureTenths || 60;
    if (inMoistureTenths >= 1000) fail('bad_input', 'moisturePct');
    const row: DryingBatch = {
      id: cmd.id,
      startedAt: cmd.at,
      inG,
      inMoistureTenths,
      outG: null,
      outMoistureTenths: null,
      doneAt: null,
      doneBy: null,
      createdBy: actor.userId,
      createdAt: cmd.at,
      syncedAt: serverNow,
      ...voidFields(),
    };
    return [{ table: 'drying', op: 'insert', row: { ...row } }];
  },

  /** Copra comes out of the dryer: the weight that dried off leaves the stock. */
  drying_done(state, cmd, p, actor) {
    const b = state.drying.find((x) => x.id === id(p, 'batchId') && !x.voidedAt) ?? fail('not_found', 'drying');
    if (b.doneAt) fail('wrong_state');
    const outG = kgToG(num(p, 'outKg', 0.1, MAX_KG)!);
    if (outG > b.inG) fail('bad_input', 'outKg');
    const outMoistureTenths = pctToTenths(num(p, 'moisturePct', 0, 100)!);
    if (outMoistureTenths > b.inMoistureTenths) fail('bad_input', 'moisturePct');
    if (Date.parse(cmd.at) < Date.parse(b.startedAt)) fail('bad_input', 'at');
    return [{ table: 'drying', op: 'update', row: { id: b.id, outG, outMoistureTenths, doneAt: cmd.at, doneBy: actor.userId } }];
  },

  /** A physical count of the copra. The records' number at that moment is kept with it. */
  stock_count(state, cmd, p, actor, serverNow) {
    const countedG = kgToG(num(p, 'countedKg', 0, MAX_KG * 100)!);
    const atState = stockSummary({ ...state, purchase: state.purchase.filter((x) => x.createdAt <= cmd.at), delivery: state.delivery.filter((d) => !d.loadedAt || d.loadedAt <= cmd.at) });
    const row: StockCount = {
      id: cmd.id,
      countedAt: cmd.at,
      countedG,
      systemG: atState.onHandG,
      note: text(p, 'note', 200, false),
      acceptedAt: null,
      acceptedBy: null,
      createdBy: actor.userId,
      createdAt: cmd.at,
      syncedAt: serverNow,
      ...voidFields(),
    };
    return [{ table: 'stock_count', op: 'insert', row: { ...row } }];
  },

  /** An owner uses a count: the stock is set to what was counted, from the moment it was counted. */
  stock_count_accept(state, cmd, p, actor) {
    requireOwner(actor);
    const c = state.stock_count.find((x) => x.id === id(p, 'countId') && !x.voidedAt) ?? fail('not_found', 'count');
    if (c.acceptedAt) fail('wrong_state');
    return [{ table: 'stock_count', op: 'update', row: { id: c.id, acceptedAt: cmd.at, acceptedBy: actor.userId } }];
  },
};

const TIME_TYPES = ['in', 'lunch', 'break', 'back', 'out'] as const satisfies readonly TimeType[];

/** A few words on an erased entry for the deletion log: ticket, names, weight and amount. */
function erasedSummary(state: State, target: string, row: unknown): Pick<DeletionLog, 'kind' | 'summary' | 'amountCents' | 'entryAt'> {
  const name = (id: string | null) =>
    !id ? '' : (state.farmer.find((x) => x.id === id) ?? state.buyer.find((x) => x.id === id) ?? state.worker.find((x) => x.id === id) ?? state.shareholder.find((x) => x.id === id) ?? state.app_user.find((x) => x.id === id))?.name ?? '';
  const join = (...parts: (string | null | false | undefined)[]) => parts.filter(Boolean).join(' · ');
  if (target === 'purchase') {
    const x = row as Purchase;
    return { kind: target, summary: join(x.ticketNo, name(x.farmerId), formatKg(x.grossG), formatPesos(x.amountCents)), amountCents: x.amountCents, entryAt: x.createdAt };
  }
  if (target === 'delivery') {
    const x = row as Delivery;
    return { kind: target, summary: join(x.ticketNo, name(x.buyerId), x.loadedG != null && formatKg(x.loadedG), x.receivedCents != null && formatPesos(x.receivedCents)), amountCents: x.receivedCents, entryAt: x.createdAt };
  }
  if (target === 'money_entry') {
    const x = row as MoneyEntry;
    const party = x.linkType === 'shareholder' || x.linkType === 'worker' ? name(x.linkId) : name(x.fromHolder ?? x.toHolder);
    return { kind: x.category, summary: join(party, formatPesos(x.amountCents), x.note), amountCents: x.amountCents, entryAt: x.date };
  }
  if (target === 'advance') {
    const x = row as Advance;
    return { kind: target, summary: join(name(x.partyId), formatPesos(x.amountCents)), amountCents: x.amountCents, entryAt: x.createdAt };
  }
  if (target === 'payslip') {
    const x = row as Payslip;
    return { kind: target, summary: join(name(x.workerId), `${x.weekStart} – ${x.weekEnd}`, formatPesos(x.netCents)), amountCents: x.netCents, entryAt: x.createdAt };
  }
  const x = row as PayAdjustment;
  return { kind: target, summary: join(name(x.workerId), x.date, formatPesos(x.amountCents), x.reason), amountCents: x.amountCents, entryAt: x.createdAt };
}

function loaderById(state: State, workerId: string) {
  return state.worker.find((w) => w.id === workerId && w.kind === 'loader') ?? fail('not_found', 'loader');
}

/**
 * On the site tablet, the owner or manager who entered their tablet PIN.
 * Returns them as the one acting, so their role's rules apply (a manager's
 * unusual rate still goes to the owners).
 */
function staffAt(state: State, p: Record<string, unknown>, actor: Actor): Actor {
  const staffId = id(p, 'staffId')!;
  const u = state.app_user.find((x) => x.id === staffId && !x.disabledAt && (x.role === 'owner' || x.role === 'manager')) ?? fail('not_found', 'staff');
  if (!state.pin.some((x) => x.id === u.id && x.kind === 'staff')) fail('not_allowed', 'no_tablet_pin');
  return { userId: u.id, role: u.role, deviceCode: actor.deviceCode };
}

/** A loader's day counts as paid once a payslip for that week was made on or after that day. */
export function dayPaid(state: Pick<State, 'payslip'>, workerId: string, date: string): boolean {
  return live(state.payslip).some((s) => s.workerId === workerId && s.weekStart <= date && date <= s.weekEnd && manilaDate(s.createdAt) >= date);
}

function timeLogRow(cmd: CommandEnvelope, suffix: string, workerId: string, type: TimeType, at: string, addedBy: string | null, note: string | null, actor: Actor, serverNow: string | null): Change {
  const row: TimeLog = { id: cmd.id + suffix, workerId, type, at, addedBy, note, createdBy: actor.userId, createdAt: cmd.at, syncedAt: serverNow, ...voidFields() };
  return { table: 'time_log', op: 'insert', row: { ...row } };
}

function loadingJobRow(cmd: CommandEnvelope, actor: Actor, f: { date: string; description: string; deliveryId: string | null; targetKg: number | null; sacks: number | null }): Change {
  return {
    table: 'loading_job',
    op: 'insert',
    row: { id: f.deliveryId ? `${cmd.id}:job` : cmd.id, ...f, createdBy: actor.userId, createdAt: cmd.at, ...voidFields() },
  };
}

function farmerPriceRow(cmd: CommandEnvelope, suffix: string, farmerId: string, mode: 'delivered' | 'pickup', centsPerKg: number, actor: Actor): Change {
  return {
    table: 'price_change',
    op: 'insert',
    row: { id: cmd.id + suffix, type: 'buy', buyerId: null, farmerId, mode, centsPerKg, effectiveAt: cmd.at, changedBy: actor.userId, requestId: null, createdAt: cmd.at },
  };
}

function emptyDelivery(cmd: CommandEnvelope, actor: Actor, serverNow: string | null, fields: Record<string, unknown>) {
  return {
    id: cmd.id,
    ticketNo: '',
    buyerId: '',
    status: 'planned',
    plannedDate: null,
    targetKg: null,
    truck: null,
    loadedG: null,
    sacks: null,
    loadedAt: null,
    loadedBy: null,
    haulingCents: 0,
    buyerGrossG: null,
    buyerMoistureTenths: null,
    buyerDeductionBp: null,
    buyerNetG: null,
    priceCentsPerKg: null,
    expectedCents: null,
    receivedCents: null,
    receivedBy: null,
    settledAt: null,
    settledBy: null,
    createdBy: actor.userId,
    createdAt: cmd.at,
    syncedAt: serverNow,
    ...voidFields(),
    ...fields,
  };
}

/** Apply a command's changes to a state, returning a new state (the old one is not changed). */
export function applyChanges(state: State, changes: readonly Change[]): State {
  const next = { ...state } as State;
  const touched = new Set<TableName>();
  for (const ch of changes) {
    if (!touched.has(ch.table)) {
      (next as unknown as Record<string, unknown[]>)[ch.table] = [...(next[ch.table] as unknown[])];
      touched.add(ch.table);
    }
    const rows = next[ch.table] as unknown as Record<string, unknown>[];
    const key = ch.table === 'setting' ? 'key' : 'id';
    const i = rows.findIndex((r) => r[key] === ch.row[key]);
    if (ch.op === 'delete') {
      if (i >= 0) rows.splice(i, 1);
    } else if (ch.op === 'insert' && i < 0) rows.push({ ...ch.row });
    else if (i >= 0) rows[i] = { ...rows[i], ...ch.row };
    else if (ch.op === 'update' && ch.table === 'setting') rows.push({ ...ch.row });
  }
  return next;
}

/** Stock on hand right now, for the warning on the Deliver screen. */
export function stockOnHandG(state: State): number {
  return stockSummary(state).onHandG;
}
