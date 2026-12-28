/**
 * Phase 3 reports: what each truck really made (with the loaders who loaded
 * it), what drying and stock counts show about weight, and each farmer's
 * statement.
 */
import { advanceBalances, type AdvanceBalance } from './advances';
import { deliveryResult, type DeliveryResult } from './dashboard';
import { workDays } from './loaders';
import { weightAfterMoistureChange } from './moisture';
import { stockSummary } from './stock';
import { manilaDate } from './time';
import { live, type DryingBatch, type Purchase, type State, type StockCount } from './types';

/**
 * Loader pay per delivery. Each loader's pay for a day (by their scheme, with
 * any approved extra) is shared equally across the trucks they marked as
 * loaded that day on the site tablet. Days with no truck marked stay as general labor.
 */
export function deliveryLoaderPay(state: State): Map<string, number> {
  const jobs = new Map(live(state.loading_job).filter((j) => j.deliveryId).map((j) => [j.id, j]));
  const liveDeliveries = new Set(live(state.delivery).map((d) => d.id));
  const out = new Map<string, number>();
  for (const w of state.worker) {
    if (w.kind !== 'loader') continue;
    const byDate = new Map<string, Set<string>>();
    for (const c of state.loading_job_crew) {
      if (c.workerId !== w.id) continue;
      const job = jobs.get(c.jobId);
      if (!job || !liveDeliveries.has(job.deliveryId!)) continue;
      const d = manilaDate(c.doneAt);
      const set = byDate.get(d) ?? new Set<string>();
      set.add(job.deliveryId!);
      byDate.set(d, set);
    }
    if (!byDate.size) continue;
    const dates = [...byDate.keys()].sort();
    for (const day of workDays(state, w.id, dates[0]!, dates[dates.length - 1]!)) {
      const trucks = [...(byDate.get(day.date) ?? [])].sort();
      if (!trucks.length || !day.payCents) continue;
      // Split to the centavo; the first trucks take the leftover centavos.
      const share = Math.floor(day.payCents / trucks.length);
      let left = day.payCents - share * trucks.length;
      for (const id of trucks) {
        const extra = left > 0 ? 1 : 0;
        left -= extra;
        out.set(id, (out.get(id) ?? 0) + share + extra);
      }
    }
  }
  return out;
}

export interface DeliveryReport extends DeliveryResult {
  /** Loaders who marked this truck done, with their share of pay. */
  crew: { workerId: string; doneAt: string }[];
}

/** Everything about one truck: weights, moisture, money and who loaded it. */
export function deliveryReport(state: State, deliveryId: string): DeliveryReport | null {
  const d = state.delivery.find((x) => x.id === deliveryId);
  if (!d) return null;
  const r = deliveryResult(d, stockSummary(state), deliveryLoaderPay(state));
  const jobIds = new Set(live(state.loading_job).filter((j) => j.deliveryId === d.id).map((j) => j.id));
  const crew = state.loading_job_crew.filter((c) => jobIds.has(c.jobId)).map((c) => ({ workerId: c.workerId, doneAt: c.doneAt }));
  return { ...r, crew };
}

export interface DryingResult {
  batch: DryingBatch;
  /** What the weight out should be if only water left: dry matter does not change. */
  expectedOutG: number | null;
  /** Expected − actual weight out: positive means more weight went than drying explains. */
  unexplainedG: number | null;
  /** Weight lost, kilos in − kilos out. */
  lostG: number | null;
}

export function dryingResult(batch: DryingBatch): DryingResult {
  if (batch.outG == null || batch.outMoistureTenths == null) return { batch, expectedOutG: null, unexplainedG: null, lostG: null };
  const expectedOutG = weightAfterMoistureChange(batch.inG, batch.inMoistureTenths, batch.outMoistureTenths);
  return { batch, expectedOutG, unexplainedG: expectedOutG - batch.outG, lostG: batch.inG - batch.outG };
}

export interface CountResult {
  count: StockCount;
  /** Counted − records: negative means less copra than the records say. */
  diffG: number;
  /** Difference as tenths of a percent of the records. */
  diffTenths: number | null;
}

export function countResult(c: StockCount): CountResult {
  const diffG = c.countedG - c.systemG;
  return { count: c, diffG, diffTenths: c.systemG > 0 ? Math.round((diffG * 1000) / c.systemG) : null };
}

/** The latest stock count that the owners have not used or set aside yet. */
export function openStockCount(state: Pick<State, 'stock_count'>): StockCount | null {
  const open = live(state.stock_count)
    .filter((c) => !c.acceptedAt)
    .sort((a, b) => b.countedAt.localeCompare(a.countedAt));
  return open[0] ?? null;
}

export interface FarmerStatement {
  farmerId: string;
  purchases: Purchase[];
  /** Weighed kilos and kilos after the moisture deduction. */
  grossG: number;
  netG: number;
  amountCents: number;
  cashPaidCents: number;
  advanceDeductedCents: number;
  advances: AdvanceBalance[];
  /** Still owed on advances, interest included. */
  advanceOwedCents: number;
}

/** A farmer's statement between two dates (inclusive, Manila): what they sold, what they were paid, and their advances. */
export function farmerStatement(state: State, farmerId: string, from: string, to: string, nowIso: string): FarmerStatement {
  const purchases = live(state.purchase)
    .filter((p) => p.farmerId === farmerId)
    .filter((p) => {
      const d = manilaDate(p.createdAt);
      return d >= from && d <= to;
    })
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const advances = advanceBalances(state, nowIso).filter((b) => b.advance.partyType === 'farmer' && b.advance.partyId === farmerId);
  return {
    farmerId,
    purchases,
    grossG: purchases.reduce((s, p) => s + p.grossG, 0),
    netG: purchases.reduce((s, p) => s + p.netG, 0),
    amountCents: purchases.reduce((s, p) => s + p.amountCents, 0),
    cashPaidCents: purchases.reduce((s, p) => s + p.cashPaidCents, 0),
    advanceDeductedCents: purchases.reduce((s, p) => s + p.advanceDeductedCents, 0),
    advances,
    advanceOwedCents: advances.reduce((s, b) => s + Math.max(0, b.balanceCents), 0),
  };
}
