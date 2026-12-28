/**
 * Records shared by the API (D1 rows) and the app (local copy).
 * Field names are camelCase here and snake_case in D1; see schema.ts.
 * Money is centavos, weight grams, moisture tenths of %, rates basis points.
 * Nothing is deleted: wrong entries get voidedAt / voidedBy / voidReason.
 */

export type Role = 'owner' | 'manager';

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
}

/**
 * A worker's pay rate. It counts only once the worker has accepted it
 * (finger signature on the screen). A new rate replaces the old one from its
 * accepted time; the old row is kept.
 */
export interface WorkerRate {
  id: string;
  workerId: string;
  payType: 'daily' | 'per_kg';
  /** Centavos per day, or centavos per kilo (₱0.20/kg = 20). */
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
  linkType: 'purchase' | 'delivery' | 'advance' | 'repayment' | 'worker' | null;
  linkId: string | null;
  note: string | null;
  createdBy: string;
  createdAt: string;
  syncedAt: string | null;
}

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
  createdAt: string;
  syncedAt: string | null;
}

export interface AdvanceRepayment extends Voidable {
  id: string;
  advanceId: string;
  amountCents: number;
  purchaseId: string | null;
  /** The worker pay entry it was taken off, or the cash entry it came in with. */
  moneyEntryId: string | null;
  date: string;
  createdBy: string;
  createdAt: string;
}

/** A manager's ask that waits for an owner: a new buying price, an advance, or a worker's rate. */
export interface ApprovalRequest {
  id: string;
  type: 'buy_price' | 'advance' | 'worker_rate';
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
} as const;
export type SettingKey = keyof typeof SETTING_DEFAULTS;

export interface Setting {
  key: SettingKey;
  value: string;
  updatedBy: string;
  updatedAt: string;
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
  };
}

export function live<T extends Partial<Voidable>>(rows: readonly T[]): T[] {
  return rows.filter((r) => !r.voidedAt);
}
