import { daysBetween, manilaDate, manilaMonth } from './time';
import { live, type Advance, type InterestType, type State } from './types';

/** Highest rates the app takes: 10% a month, or 120% a year. */
export const MAX_INTEREST_BP: Record<Exclude<InterestType, 'none'>, number> = { month: 1000, year: 12000 };

/** Above this simple yearly rate the app shows a caution (courts can cut rates they find too high). */
export const HIGH_YEARLY_BP = 2400;

export interface InterestTerms {
  type: InterestType;
  /** Basis points per month or per year. */
  rateBp: number;
  /** YYYY-MM-DD the interest counts from. */
  start: string;
  /** YYYY-MM-DD it is due; interest stops here. */
  due: string;
}

/** Days the interest runs: from the start date to the due date. */
export function interestDays(t: Pick<InterestTerms, 'start' | 'due'>): number {
  return Math.max(0, daysBetween(t.start, t.due));
}

/**
 * Simple interest on the amount for the whole term, rounded to the centavo
 * (half up). A month counts as 30 days and a year as 365.
 * Worked out with whole numbers so it is the same on every device.
 */
export function interestFor(amountCents: number, t: InterestTerms): number {
  if (t.type === 'none' || t.rateBp <= 0) return 0;
  const days = BigInt(interestDays(t));
  const per = BigInt(t.type === 'month' ? 30 : 365);
  const num = BigInt(amountCents) * BigInt(t.rateBp) * days;
  const den = 10000n * per;
  return Number((num * 2n + den) / (2n * den));
}

/** The simple yearly rate in basis points, as the agreement shows it. */
export function yearlyRateBp(type: InterestType, rateBp: number): number {
  return type === 'month' ? rateBp * 12 : type === 'year' ? rateBp : 0;
}

/** Amount plus interest. */
export function totalDue(a: Pick<Advance, 'amountCents' | 'interestCents'>): number {
  return a.amountCents + (a.interestCents ?? 0);
}

export interface AdvanceBalance {
  advance: Advance;
  /** Amount plus interest. */
  totalDueCents: number;
  repaidCents: number;
  /** Of what was repaid, the part that went to interest (interest is paid first). */
  interestPaidCents: number;
  principalPaidCents: number;
  balanceCents: number;
  overdue: boolean;
  daysLate: number;
}

/** Balances of signed (active) advances, interest included. */
export function advanceBalances(state: Pick<State, 'advance' | 'advance_repayment'>, nowIso: string): AdvanceBalance[] {
  const repaid = new Map<string, number>();
  for (const r of live(state.advance_repayment)) repaid.set(r.advanceId, (repaid.get(r.advanceId) ?? 0) + r.amountCents);
  const today = manilaDate(nowIso);
  return live(state.advance)
    .filter((a) => a.status === 'active')
    .map((advance) => {
      const repaidCents = repaid.get(advance.id) ?? 0;
      const totalDueCents = totalDue(advance);
      const interestPaidCents = Math.min(repaidCents, advance.interestCents ?? 0);
      const balanceCents = totalDueCents - repaidCents;
      const overdue = balanceCents > 0 && advance.dueDate < today;
      const daysLate = overdue ? daysBetween(advance.dueDate, today) : 0;
      return { advance, totalDueCents, repaidCents, interestPaidCents, principalPaidCents: repaidCents - interestPaidCents, balanceCents, overdue, daysLate };
    });
}

/** Total owed to the business on advances, interest included. */
export function advancesOwed(state: Pick<State, 'advance' | 'advance_repayment'>, nowIso: string): number {
  return advanceBalances(state, nowIso).reduce((s, b) => s + Math.max(0, b.balanceCents), 0);
}

/**
 * Interest received in a month (Manila time). Each advance's repayments are
 * taken in date order and go to interest first, then to the amount lent.
 */
export function interestReceived(state: Pick<State, 'advance' | 'advance_repayment'>, month: string): number {
  const byAdvance = new Map<string, { date: string; id: string; amountCents: number }[]>();
  for (const r of live(state.advance_repayment)) {
    const list = byAdvance.get(r.advanceId) ?? [];
    list.push(r);
    byAdvance.set(r.advanceId, list);
  }
  let total = 0;
  for (const a of live(state.advance)) {
    if (a.status !== 'active' || !(a.interestCents > 0)) continue;
    let interestLeft = a.interestCents;
    const list = (byAdvance.get(a.id) ?? []).sort((x, y) => x.date.localeCompare(y.date) || x.id.localeCompare(y.id));
    for (const r of list) {
      if (interestLeft <= 0) break;
      const toInterest = Math.min(interestLeft, r.amountCents);
      interestLeft -= toInterest;
      if (manilaMonth(r.date) === month) total += toInterest;
    }
  }
  return total;
}

/**
 * Open advances for one borrower that are repaid a given way (or any way when
 * `repayment` is null), oldest due date first; this is the order deductions are applied in.
 */
export function openAdvancesFor(
  state: Pick<State, 'advance' | 'advance_repayment'>,
  partyType: Advance['partyType'],
  partyId: string,
  repayment: Advance['repayment'] | null,
  nowIso: string,
): AdvanceBalance[] {
  return advanceBalances(state, nowIso)
    .filter((b) => b.advance.partyType === partyType && b.advance.partyId === partyId && (repayment == null || b.advance.repayment === repayment) && b.balanceCents > 0)
    .sort((a, b) => a.advance.dueDate.localeCompare(b.advance.dueDate) || a.advance.createdAt.localeCompare(b.advance.createdAt));
}

/** Split a deduction across open advances, oldest first. */
export function splitDeduction(open: readonly AdvanceBalance[], amountCents: number): { advanceId: string; amountCents: number }[] {
  const out: { advanceId: string; amountCents: number }[] = [];
  let left = amountCents;
  for (const b of open) {
    if (left <= 0) break;
    const take = Math.min(left, b.balanceCents);
    if (take > 0) out.push({ advanceId: b.advance.id, amountCents: take });
    left -= take;
  }
  return out;
}
