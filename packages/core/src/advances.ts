import { manilaDate } from './time';
import { live, type Advance, type State } from './types';

export interface AdvanceBalance {
  advance: Advance;
  repaidCents: number;
  balanceCents: number;
  overdue: boolean;
  daysLate: number;
}

/** Balances of signed (active) advances. Interest comes in phase 2. */
export function advanceBalances(state: Pick<State, 'advance' | 'advance_repayment'>, nowIso: string): AdvanceBalance[] {
  const repaid = new Map<string, number>();
  for (const r of live(state.advance_repayment)) repaid.set(r.advanceId, (repaid.get(r.advanceId) ?? 0) + r.amountCents);
  const today = manilaDate(nowIso);
  return live(state.advance)
    .filter((a) => a.status === 'active')
    .map((advance) => {
      const repaidCents = repaid.get(advance.id) ?? 0;
      const balanceCents = advance.amountCents - repaidCents;
      const overdue = balanceCents > 0 && advance.dueDate < today;
      const daysLate = overdue ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${advance.dueDate}T00:00:00Z`)) / 86400000) : 0;
      return { advance, repaidCents, balanceCents, overdue, daysLate };
    });
}

/** Total owed to the business on advances. */
export function advancesOwed(state: Pick<State, 'advance' | 'advance_repayment'>, nowIso: string): number {
  return advanceBalances(state, nowIso).reduce((s, b) => s + Math.max(0, b.balanceCents), 0);
}

/**
 * Open advances for one borrower that are repaid a given way, oldest due date
 * first; this is the order deductions are applied in.
 */
export function openAdvancesFor(
  state: Pick<State, 'advance' | 'advance_repayment'>,
  partyType: Advance['partyType'],
  partyId: string,
  repayment: Advance['repayment'],
  nowIso: string,
): AdvanceBalance[] {
  return advanceBalances(state, nowIso)
    .filter((b) => b.advance.partyType === partyType && b.advance.partyId === partyId && b.advance.repayment === repayment && b.balanceCents > 0)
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
