import { live, manilaDate, type State } from '@copra/core';
import type { PickItem } from '../ui/ui';

export function nameOf(state: State, id: string | null | undefined): string {
  if (!id) return '';
  return (
    state.farmer.find((x) => x.id === id)?.name ??
    state.app_user.find((x) => x.id === id)?.name ??
    state.worker.find((x) => x.id === id)?.name ??
    state.buyer.find((x) => x.id === id)?.name ??
    state.shareholder.find((x) => x.id === id)?.name ??
    '?'
  );
}

/** Farmers, most recently sold to first. */
export function farmerItems(state: State): PickItem[] {
  const last = new Map<string, string>();
  for (const p of live(state.purchase)) if ((last.get(p.farmerId) ?? '') < p.createdAt) last.set(p.farmerId, p.createdAt);
  return state.farmer
    .filter((f) => !f.removedAt)
    .sort((a, b) => (last.get(b.id) ?? b.createdAt).localeCompare(last.get(a.id) ?? a.createdAt))
    .map((f) => ({ id: f.id, label: f.name, sub: f.barangay ?? undefined }));
}

/** Buyers, most recently delivered to first. */
export function buyerItems(state: State): PickItem[] {
  const last = new Map<string, string>();
  for (const d of live(state.delivery)) if ((last.get(d.buyerId) ?? '') < d.createdAt) last.set(d.buyerId, d.createdAt);
  return [...state.buyer]
    .sort((a, b) => (last.get(b.id) ?? b.createdAt).localeCompare(last.get(a.id) ?? a.createdAt))
    .map((b) => ({ id: b.id, label: b.name }));
}

/** The hauler on this phone's most recent purchase today, to pre-select. */
export function lastHauler(state: State, userId: string, today: string): string | null {
  const mine = live(state.purchase)
    .filter((p) => p.createdBy === userId && p.haulerId && manilaDate(p.createdAt) === today)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return mine[0]?.haulerId ?? null;
}
