import { advanceBalances } from './advances';
import { loaderEarned } from './loaders';
import { live, type State, type Worker, type WorkerRate } from './types';

/** The worker's accepted rate in effect at `at` (or now). A rate counts from when it was accepted. */
export function acceptedRateAt(state: Pick<State, 'worker_rate'>, workerId: string, at?: string): WorkerRate | null {
  const limit = at ? Date.parse(at) : Infinity;
  let best: WorkerRate | null = null;
  for (const r of state.worker_rate) {
    if (r.workerId !== workerId || r.status !== 'accepted' || !r.acceptedAt) continue;
    const t = Date.parse(r.acceptedAt);
    if (t > limit) continue;
    if (!best || t > Date.parse(best.acceptedAt!)) best = r;
  }
  return best;
}

/** A rate waiting for the worker's acceptance or an owner's approval, if any. */
export function openRate(state: Pick<State, 'worker_rate'>, workerId: string): WorkerRate | null {
  return state.worker_rate.find((r) => r.workerId === workerId && (r.status === 'offered' || r.status === 'pending')) ?? null;
}

/** Hauling pay for a weight at a per-kilo rate, rounded to the centavo. */
export function haulPay(grams: number, centsPerKg: number): number {
  return Math.round((grams * centsPerKg) / 1000);
}

export interface WorkerPaySummary {
  worker: Worker;
  rate: WorkerRate | null;
  /** Kilos hauled (haulers). */
  hauledG: number;
  /** Pay earned: hauling pay (haulers) or days logged on the site tablet × the accepted daily rate (loaders). */
  earnedCents: number;
  /** Cash paid plus advance taken off pay, on payslips and earlier payments. */
  paidCents: number;
  /** Still owed to the worker. */
  dueCents: number;
  /** What the worker still owes on advances repaid from pay. */
  advanceOwedCents: number;
}

export function workerPay(state: State, nowIso: string): WorkerPaySummary[] {
  const hauled = new Map<string, { g: number; cents: number }>();
  for (const p of live(state.purchase)) {
    if (!p.haulerId) continue;
    const h = hauled.get(p.haulerId) ?? { g: 0, cents: 0 };
    h.g += p.grossG;
    h.cents += p.haulCents;
    hauled.set(p.haulerId, h);
  }
  const payEntryWorker = new Map<string, string>();
  const paid = new Map<string, number>();
  for (const e of live(state.money_entry)) {
    if (e.category !== 'worker_pay' || e.linkType !== 'worker' || !e.linkId) continue;
    payEntryWorker.set(e.id, e.linkId);
    paid.set(e.linkId, (paid.get(e.linkId) ?? 0) + e.amountCents);
  }
  for (const r of live(state.advance_repayment)) {
    const w = r.moneyEntryId ? payEntryWorker.get(r.moneyEntryId) : undefined;
    if (w) paid.set(w, (paid.get(w) ?? 0) + r.amountCents);
  }
  // Payslips: gross is the cash handed over plus the advance taken off.
  for (const p of live(state.payslip)) paid.set(p.workerId, (paid.get(p.workerId) ?? 0) + p.grossCents);
  const owed = new Map<string, number>();
  for (const b of advanceBalances(state, nowIso)) {
    if (b.advance.partyType !== 'worker' || b.balanceCents <= 0) continue;
    owed.set(b.advance.partyId, (owed.get(b.advance.partyId) ?? 0) + b.balanceCents);
  }
  return state.worker.map((worker) => {
    const h = hauled.get(worker.id) ?? { g: 0, cents: 0 };
    const paidCents = paid.get(worker.id) ?? 0;
    const earnedCents = worker.kind === 'hauler' ? h.cents : loaderEarned(state, worker.id);
    return {
      worker,
      rate: acceptedRateAt(state, worker.id, nowIso),
      hauledG: h.g,
      earnedCents,
      paidCents,
      dueCents: earnedCents - paidCents,
      advanceOwedCents: owed.get(worker.id) ?? 0,
    };
  });
}
