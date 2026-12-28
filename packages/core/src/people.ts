import { advanceBalances } from './advances';
import { loaderStatus } from './loaders';
import type { Farmer, State, Worker } from './types';
import { workerPay } from './workers';

/**
 * Removing a farmer or worker only takes them off lists, pickers and the
 * tablet. Their tickets, advances, time logs and pay stay in the books and in
 * every report, and they can be brought back.
 */
export function isRemoved(p: Pick<Farmer, 'removedAt'> | Pick<Worker, 'removedAt'>, atIso?: string): boolean {
  if (!p.removedAt) return false;
  // Something done before the remove (say, offline on a phone) still counts.
  return atIso == null || p.removedAt <= atIso;
}

export function activeFarmers(state: Pick<State, 'farmer'>): Farmer[] {
  return state.farmer.filter((f) => !f.removedAt);
}

export function activeWorkers(state: Pick<State, 'worker'>): Worker[] {
  return state.worker.filter((w) => !w.removedAt);
}

export type RemoveBlock = 'has_advance' | 'pay_owed' | 'on_site';

/** An advance not finished yet: asked, approved but not handed over, or still owed. */
function openAdvance(state: Pick<State, 'advance' | 'advance_repayment'>, partyType: 'farmer' | 'worker', partyId: string, nowIso: string): boolean {
  const pending = state.advance.some(
    (a) => a.partyType === partyType && a.partyId === partyId && !a.voidedAt && (a.status === 'requested' || a.status === 'approved'),
  );
  if (pending) return true;
  return advanceBalances(state, nowIso).some((b) => b.advance.partyType === partyType && b.advance.partyId === partyId && b.balanceCents > 0);
}

/** Why a farmer can't be removed yet, or null when they can. */
export function farmerRemoveBlock(state: State, farmerId: string, nowIso: string): RemoveBlock | null {
  return openAdvance(state, 'farmer', farmerId, nowIso) ? 'has_advance' : null;
}

/** Why a worker can't be removed yet, or null when they can. */
export function workerRemoveBlock(state: State, workerId: string, nowIso: string): RemoveBlock | null {
  if (openAdvance(state, 'worker', workerId, nowIso)) return 'has_advance';
  if (loaderStatus(state, workerId, nowIso) !== 'off') return 'on_site';
  const pay = workerPay(state, nowIso).find((w) => w.worker.id === workerId);
  if (pay && pay.dueCents > 0) return 'pay_owed';
  return null;
}
