/**
 * Records shared by the API (D1 rows) and the app (local copy).
 * Field names are camelCase here and snake_case in D1; see schema.ts.
 * Money is centavos, weight grams, moisture tenths of %, rates basis points.
 * Nothing is deleted: wrong entries get voidedAt / voidedBy / voidReason.
 */

/** 'site' is the shared tablet at the warehouse: it can only show the loader screens. */
export type Role = 'owner' | 'manager' | 'site';

export interface Voidable {
  voidedAt: string | null;
  voidedBy: string | null;
  voidReason: string | null;
}

export interface AppUser {
  id: string;
  name: string;
  role: Role;
  disabledAt: string | null;
  createdAt: string;
}

export interface Farmer {
  id: string;
  name: string;
  barangay: string | null;
  phone: string | null;
  createdBy: string;
  createdAt: string;
  /** Set when an owner removes the farmer from lists. Their records stay. */
  removedAt?: string | null;
  removedBy?: string | null;
}

export interface Buyer {
  id: string;
  name: string;
  truckloadKg: number | null;
  createdBy: string;
  createdAt: string;
}

/**
 * A worker who is not an app user. Loaders are on call and paid per day;
 * haulers bring copra from the buying area to the warehouse and are paid per kilo.
 */
export interface Worker {
  id: string;
  name: string;
  kind: 'loader' | 'hauler';
  createdBy: string;
  createdAt: string;
  /** Set when the worker is removed from lists and the tablet. Their records stay. */
  removedAt?: string | null;
  removedBy?: string | null;
}

/**
 * A worker's pay rate. It counts only once the worker has accepted it
 * (finger signature on the screen). A new rate replaces the old one from its
 * accepted time; the old row is kept.
 */
/** How a worker is paid. Loaders: the first four; haulers: per_kg. */
export type PayType = 'daily' | 'half_day' | 'per_truck' | 'per_kg_loaded' | 'per_kg';
export const LOADER_PAY_TYPES = ['daily', 'half_day', 'per_truck', 'per_kg_loaded'] as const;
export type LoaderPayType = (typeof LOADER_PAY_TYPES)[number];

export interface WorkerRate {
  id: string;
  workerId: string;
  payType: PayType;
  /**
   * daily: centavos per day worked. half_day: centavos per full day; a day of
   * 5 hours or less on site pays half. per_truck: centavos per truck or job
   * the loader marked done. per_kg_loaded: centavos per kilo of the trucks
   * they loaded, shared with the crew. per_kg (haulers): centavos per kilo hauled.
   */
  rateCents: number;
  /** 'pending': waiting for an owner (manager asked for a non-default rate); 'offered': waiting for the worker; 'accepted'. */
  status: 'pending' | 'offered' | 'accepted' | 'declined';
  setBy: string;
  setAt: string;
  decidedBy: string | null;
  acceptedAt: string | null;
  acceptanceSignature: string | null;
  createdAt: string;
}

export interface PriceChange {
  id: string;
  type: 'buy' | 'sell';
  buyerId: string | null;
  /** Set for a price agreed with one farmer; null for the default buying price. */
  farmerId: string | null;
  /** For a farmer's price: whether it is for copra picked up or delivered to the warehouse. Null for the default (delivered) price and selling prices. */
  mode: PurchaseMode | null;
  /** Price per kilo of copra at 6% moisture (net kilos). */
  centsPerKg: number;
  effectiveAt: string;
  changedBy: string;
  requestId: string | null;
  createdAt: string;
}

/**
 * 'delivered': the farmer brings the copra to the warehouse. 'pickup': the business
 * fetches it, which costs hauling, so the farmer gets a lower price.
 */
export type PurchaseMode = 'delivered' | 'pickup';

export interface Purchase extends Voidable {
  id: string;
  ticketNo: string;
  farmerId: string;
  mode: PurchaseMode;
  sacks: number | null;
  grossG: number;
  moistureTenths: number;
  deductionBp: number;
  deductionG: number;
  netG: number;
  priceCentsPerKg: number;
  amountCents: number;
  advanceDeductedCents: number;
  cashPaidCents: number;
  /** Whose cash paid the farmer. */
  paidBy: string;
  /** Worker who hauled this copra to the warehouse, paid per kilo (pickups only). */
  haulerId: string | null;
  /** Hauling pay for this purchase: weighed kilos × the hauler's accepted rate. Part of the copra's cost. */
  haulCents: number;
  createdBy: string;
  createdAt: string;
  syncedAt: string | null;
}

export type DeliveryStatus = 'planned' | 'loaded' | 'settled';

export interface Delivery extends Voidable {
  id: string;
  ticketNo: string;
  buyerId: string;
  status: DeliveryStatus;
  plannedDate: string | null;
  targetKg: number | null;
  truck: string | null;
  loadedG: number | null;
  sacks: number | null;
  loadedAt: string | null;
  loadedBy: string | null;
  haulingCents: number;
  buyerGrossG: number | null;
  buyerMoistureTenths: number | null;
  buyerDeductionBp: number | null;
  buyerNetG: number | null;
  priceCentsPerKg: number | null;
  expectedCents: number | null;
  receivedCents: number | null;
  /** Who received the sale money. */
  receivedBy: string | null;
  settledAt: string | null;
  settledBy: string | null;
  createdBy: string;
  createdAt: string;
  syncedAt: string | null;
}

export const MONEY_CATEGORIES = [
  'capital_in',
  'owner_withdrawal',
  'give_cash',
  'farmer_payment',
  'farmer_advance',
  'worker_advance',
  'worker_pay',
  'advance_repaid',
  'sale_payment',
  'hauling',
  'drying_fuel',
  'supplies',
  'other_expense',
  'share_payout',
] as const;
export type MoneyCategory = (typeof MONEY_CATEGORIES)[number];

/** Categories a person can pick on the Cash out screen. */
export const CASH_OUT_CATEGORIES = [
  'give_cash',
  'hauling',
  'drying_fuel',
  'supplies',
  'other_expense',
  'owner_withdrawal',
] as const satisfies readonly MoneyCategory[];
export type CashOutCategory = (typeof CASH_OUT_CATEGORIES)[number];

/** Costs that reduce profit in the month they were spent. */
export const EXPENSE_CATEGORIES: readonly MoneyCategory[] = ['drying_fuel', 'supplies', 'other_expense'];

/**
 * Every peso is one entry. `fromHolder` null means the money came from outside
 * the business (capital, a buyer's payment); `toHolder` null means it left the
 * business (a farmer, a trucker, a shop). A holder is an app user who keeps
 * business cash. A holder's cash = everything to them − everything from them.
 */
export interface MoneyEntry extends Voidable {
  id: string;
  date: string;
  category: MoneyCategory;
  amountCents: number;
  fromHolder: string | null;
  toHolder: string | null;
  linkType: 'purchase' | 'delivery' | 'advance' | 'repayment' | 'worker' | 'payslip' | 'shareholder' | null;
  linkId: string | null;
  note: string | null;
  createdBy: string;
  createdAt: string;
  syncedAt: string | null;
}

export type InterestType = 'none' | 'month' | 'year';

export type AdvanceStatus = 'requested' | 'approved' | 'declined' | 'active';

export interface Advance extends Voidable {
  id: string;
  partyType: 'farmer' | 'worker';
  partyId: string;
  amountCents: number;
  purpose: string | null;
  dueDate: string;
  /** 'sales': off the farmer's next copra sales; 'pay': off the worker's next pay; 'cash': paid back in cash. */
  repayment: 'sales' | 'pay' | 'cash';
  status: AdvanceStatus;
  requestedBy: string;
  requestedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  givenBy: string | null;
  termsText: string | null;
  borrowerSignature: string | null;
  ownerSignature: string | null;
  signedBy: string | null;
  signedAt: string | null;
  signedDevice: string | null;
  /** SHA-256 of the signed agreement, set by the server. */
  docHash: string | null;
  /**
   * Interest, set by an owner when the agreement is signed. Simple interest on
   * the amount, from interestStart to the due date: 'month' is a rate per
   * month (30 days), 'year' a rate per year (365 days). It stops at the due date.
   */
  interestType: InterestType;
  /** Basis points per month or per year (1% = 100). 0 when there is no interest. */
  interestRateBp: number;
  interestStart: string | null;
  /** Interest in pesos for the whole term, worked out when signed. Total due = amountCents + interestCents. */
  interestCents: number;
  createdAt: string;
  syncedAt: string | null;
}

export interface AdvanceRepayment extends Voidable {
  id: string;
  advanceId: string;
  amountCents: number;
  purchaseId: string | null;
  /** The worker pay entry or payslip it was taken off, or the cash entry it came in with. */
  moneyEntryId: string | null;
  date: string;
  createdBy: string;
  createdAt: string;
}

/** A manager's ask that waits for an owner: a new buying price, an advance, or a worker's rate. */
export interface ApprovalRequest {
  id: string;
  type: 'buy_price' | 'advance' | 'worker_rate' | 'pay_adjust';
  refId: string | null;
  centsPerKg: number | null;
  note: string | null;
  status: 'pending' | 'approved' | 'declined';
  requestedBy: string;
  requestedAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
}

export interface CashCount {
  id: string;
  holderId: string;
  countedCents: number;
  expectedCents: number;
  countedAt: string;
  createdBy: string;
  syncedAt: string | null;
}

export const SETTING_DEFAULTS = {
  /** Size of a truckload in kilos; 0 means not set yet (no truckload alert). */
  truckload_kg: 0,
  /** Hoped-for gap between selling and buying price, centavos per kilo; 0 means not set. */
  target_gap_cents: 0,
  /** Default hauler rate, centavos per kilo (₱0.20/kg). */
  default_haul_cents_per_kg: 20,
  /** Default loader on-call rate, centavos per day; 0 means not set yet. */
  default_daily_cents: 0,
  /** First day of the pay week: 1 = Monday … 7 = Sunday. */
  pay_week_start: 1,
  /** A cost at or above this (centavos) is flagged to the owners; 0 turns the alert off. Default ₱5,000. */
  large_expense_cents: 500000,
  /** Days a manager may hold business cash without a cash count before owners are told; 0 turns it off. */
  cash_count_days: 2,
} as const;
export type SettingKey = keyof typeof SETTING_DEFAULTS;

export interface Setting {
  key: SettingKey;
  value: string;
  updatedBy: string;
  updatedAt: string;
}


export type TimeType = 'in' | 'lunch' | 'break' | 'back' | 'out';

/**
 * One tap on the site tablet (time in, lunch, short break, back, time out).
 * A tap the manager or an owner adds later for a missed one has addedBy and a note.
 */
export interface TimeLog extends Voidable {
  id: string;
  workerId: string;
  type: TimeType;
  /** When it happened: the tablet's time for a tap, or the time typed for a fix. */
  at: string;
  addedBy: string | null;
  note: string | null;
  createdBy: string;
  createdAt: string;
  syncedAt: string | null;
}

/** Work the loaders do: loading a truck for a delivery, or other loading the manager sets up. */
export interface LoadingJob extends Voidable {
  id: string;
  /** Day of the work, YYYY-MM-DD (Manila). */
  date: string;
  /** Buyer's name for a truck, or what to load. */
  description: string;
  deliveryId: string | null;
  targetKg: number | null;
  sacks: number | null;
  createdBy: string;
  createdAt: string;
}

/** A loader who marked a loading job done on the tablet. */
export interface LoadingCrew {
  id: string;
  jobId: string;
  workerId: string;
  doneAt: string;
  createdBy: string;
  createdAt: string;
}

/** One week's pay to a worker, worked out from the tablet's logs (loaders) or the pickups hauled (haulers). */
export interface Payslip extends Voidable {
  id: string;
  workerId: string;
  weekStart: string;
  weekEnd: string;
  days: number;
  hauledG: number;
  grossCents: number;
  advanceCents: number;
  netCents: number;
  paidBy: string;
  createdBy: string;
  createdAt: string;
  syncedAt: string | null;
}

/**
 * A 4-digit PIN for the site tablet, kept as a PBKDF2 hash made on the device.
 * 'loader': a loader's own PIN. 'staff': an owner's or the manager's PIN for the tablet's manager screens.
 * Only the site tablet receives these.
 */
export interface Pin {
  id: string;
  kind: 'loader' | 'staff';
  salt: string;
  hash: string;
  setBy: string;
  setAt: string;
}

/**
 * A batch of copra dried at the warehouse. Starting it changes nothing; when it
 * is done, the bodega loses the weight that dried off (the cost stays, so each
 * kilo left costs a little more). The app compares the weight out with what
 * the moisture change explains.
 */
export interface DryingBatch extends Voidable {
  id: string;
  startedAt: string;
  inG: number;
  inMoistureTenths: number;
  outG: number | null;
  outMoistureTenths: number | null;
  doneAt: string | null;
  doneBy: string | null;
  createdBy: string;
  createdAt: string;
  syncedAt: string | null;
}

/**
 * A physical count of the copra in the bodega. `systemG` is what the records
 * said at that moment. Owners can use a count to set the stock to what was
 * counted (accepted): the difference is booked then as weight lost or found.
 */
export interface StockCount extends Voidable {
  id: string;
  countedAt: string;
  countedG: number;
  systemG: number;
  note: string | null;
  acceptedAt: string | null;
  acceptedBy: string | null;
  createdBy: string;
  createdAt: string;
  syncedAt: string | null;
}

/**
 * Extra pay for one loader on one day, with the reason: for example the truck
 * was estimated at 8 t and turned out 10 t. The manager's need an owner's
 * approval; an owner's count straight away. Only approved extra is paid.
 */
export interface PayAdjustment extends Voidable {
  id: string;
  workerId: string;
  /** The work day, YYYY-MM-DD (Manila). */
  date: string;
  amountCents: number;
  reason: string;
  /** Optional: what the load was estimated at and what it really was, in kilos. */
  estimateKg: number | null;
  actualKg: number | null;
  status: 'pending' | 'approved' | 'declined';
  createdBy: string;
  createdAt: string;
  decidedBy: string | null;
  decidedAt: string | null;
}

/** A person who gets a share of each delivery's profit. */
export interface Shareholder {
  id: string;
  name: string;
  createdBy: string;
  createdAt: string;
}

export type ShareKind = 'percent' | 'fixed';

/**
 * One person's share in a share plan. A plan is every line with the same
 * planId; the newest plan in force when a delivery is settled is the one used,
 * so changing shares never changes past deliveries. Fixed shares are pesos per
 * delivery and come off the profit first; percent shares split what is left
 * and add up to 100%.
 */
export interface ShareRule {
  id: string;
  planId: string;
  shareholderId: string;
  kind: ShareKind;
  /** Hundredths of a percent (2500 = 25%); null for a fixed share. */
  percentBp: number | null;
  /** Pesos per delivery, in centavos; null for a percent share. */
  fixedCents: number | null;
  effectiveAt: string;
  setBy: string;
  createdAt: string;
}

/**
 * When a delivery's profit does not cover the fixed shares, the owner says
 * whether fixed shares are paid anyway. The newest choice for a delivery counts;
 * with no choice they are paid.
 */
export interface ShareChoice {
  id: string;
  deliveryId: string;
  payFixed: number;
  decidedBy: string;
  decidedAt: string;
}

/**
 * What an owner erased, kept after the entry itself is gone (Jomz: "Deletions
 * should be logged" with a reason). Only owners see it.
 */
export interface DeletionLog {
  id: string;
  /** The table the entry was in (purchase, delivery, money_entry, advance, payslip, pay_adjustment). */
  tableName: string;
  /** For a cash line its category, else the table name again: picks the label. */
  kind: string;
  /** Ticket, names and amounts, in a few words, so the log says what it was. */
  summary: string;
  amountCents: number | null;
  /** When the entry was made. */
  entryAt: string;
  reason: string;
  deletedBy: string;
  deletedAt: string;
}

export interface State {
  app_user: AppUser[];
  farmer: Farmer[];
  buyer: Buyer[];
  worker: Worker[];
  worker_rate: WorkerRate[];
  price_change: PriceChange[];
  purchase: Purchase[];
  delivery: Delivery[];
  money_entry: MoneyEntry[];
  advance: Advance[];
  advance_repayment: AdvanceRepayment[];
  request: ApprovalRequest[];
  cash_count: CashCount[];
  setting: Setting[];
  time_log: TimeLog[];
  loading_job: LoadingJob[];
  loading_job_crew: LoadingCrew[];
  payslip: Payslip[];
  pin: Pin[];
  drying: DryingBatch[];
  stock_count: StockCount[];
  pay_adjustment: PayAdjustment[];
  shareholder: Shareholder[];
  share_rule: ShareRule[];
  share_choice: ShareChoice[];
  deletion_log: DeletionLog[];
}

export type TableName = keyof State;
export type Row<T extends TableName> = State[T][number];

export function emptyState(): State {
  return {
    app_user: [],
    farmer: [],
    buyer: [],
    worker: [],
    worker_rate: [],
    price_change: [],
    purchase: [],
    delivery: [],
    money_entry: [],
    advance: [],
    advance_repayment: [],
    request: [],
    cash_count: [],
    setting: [],
    time_log: [],
    loading_job: [],
    loading_job_crew: [],
    payslip: [],
    pin: [],
    drying: [],
    stock_count: [],
    pay_adjustment: [],
    shareholder: [],
    share_rule: [],
    share_choice: [],
    deletion_log: [],
  };
}

export function live<T extends Partial<Voidable>>(rows: readonly T[]): T[] {
  return rows.filter((r) => !r.voidedAt);
}
