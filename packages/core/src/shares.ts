/**
 * Shareholders' part of each truck's profit.
 *
 * Profit of a settled truck = what the buyer paid − what that copra cost −
 * trucking to the buyer − the loaders' pay for that truck (the same number the
 * truck's slip shows). Fixed shares are pesos per truck and come off first;
 * percent shares split what is left. When the profit does not cover the fixed
 * shares, nobody gets a percent share, and the fixed shares are paid unless an
 * owner chose not to for that truck. The plan used is the one in force when the
 * truck was settled, so changing shares never changes past trucks.
 */
import { deliveryResult } from './dashboard';
import { deliveryLoaderPay } from './reports';
import { stockSummary } from './stock';
import { live, type Delivery, type ShareKind, type ShareRule, type State } from './types';

export interface SharePlanLine {
  shareholderId: string;
  kind: ShareKind;
  percentBp: number | null;
  fixedCents: number | null;
}

export interface SharePlan {
  planId: string;
  effectiveAt: string;
  lines: SharePlanLine[];
}

/** Every share plan, oldest first. */
export function sharePlans(state: Pick<State, 'share_rule'>): SharePlan[] {
  const byPlan = new Map<string, ShareRule[]>();
  for (const r of state.share_rule) byPlan.set(r.planId, [...(byPlan.get(r.planId) ?? []), r]);
  return [...byPlan.entries()]
    .map(([planId, rules]) => ({
      planId,
      effectiveAt: rules[0]!.effectiveAt,
      lines: rules
        .slice()
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((r) => ({ shareholderId: r.shareholderId, kind: r.kind, percentBp: r.percentBp, fixedCents: r.fixedCents })),
    }))
    .sort((a, b) => a.effectiveAt.localeCompare(b.effectiveAt) || a.planId.localeCompare(b.planId));
}

/** The plan in force at a moment, or null before the first plan. A plan with no lines means no shares. */
export function sharePlanAt(state: Pick<State, 'share_rule'>, at: string): SharePlan | null {
  let found: SharePlan | null = null;
  for (const plan of sharePlans(state)) if (plan.effectiveAt <= at) found = plan;
  return found;
}

export function currentSharePlan(state: Pick<State, 'share_rule'>): SharePlan | null {
  const plans = sharePlans(state);
  return plans[plans.length - 1] ?? null;
}

export interface ShareLine extends SharePlanLine {
  amountCents: number;
}

export interface DeliveryShares {
  deliveryId: string;
  profitCents: number;
  fixedTotalCents: number;
  /** True when the profit is less than the fixed shares: an owner may choose not to pay them for this truck. */
  shortfall: boolean;
  /** Fixed shares are paid for this truck. */
  fixedPaid: boolean;
  /** Who made the choice, when one was made. */
  choiceBy: string | null;
  /** What the percent shares split: the profit after the fixed shares, never below zero. */
  remainderCents: number;
  lines: ShareLine[];
  totalCents: number;
}

/** Newest owner choice for a truck: pay fixed shares (true), not (false), or none made (null). */
export function shareChoice(state: Pick<State, 'share_choice'>, deliveryId: string): { payFixed: boolean; by: string } | null {
  const rows = state.share_choice.filter((c) => c.deliveryId === deliveryId).sort((a, b) => a.decidedAt.localeCompare(b.decidedAt) || a.id.localeCompare(b.id));
  const last = rows[rows.length - 1];
  return last ? { payFixed: !!last.payFixed, by: last.decidedBy } : null;
}

/** Split for one truck, from its profit. Null when the truck is not settled or there is no plan yet. */
export function splitProfit(state: Pick<State, 'share_rule' | 'share_choice'>, d: Delivery, profitCents: number): DeliveryShares | null {
  if (d.voidedAt || d.status !== 'settled' || !d.settledAt) return null;
  const plan = sharePlanAt(state, d.settledAt);
  if (!plan || !plan.lines.length) return null;
  const fixed = plan.lines.filter((l) => l.kind === 'fixed');
  const percent = plan.lines.filter((l) => l.kind === 'percent');
  const fixedTotalCents = fixed.reduce((s, l) => s + (l.fixedCents ?? 0), 0);
  const shortfall = fixed.length > 0 && profitCents < fixedTotalCents;
  const choice = shortfall ? shareChoice(state, d.id) : null;
  const fixedPaid = fixed.length > 0 && (!shortfall || (choice?.payFixed ?? true));
  const remainderCents = shortfall ? 0 : Math.max(0, profitCents - fixedTotalCents);
  // Split to the centavo; the first lines take the leftover centavos.
  const raw = percent.map((l) => Math.floor((remainderCents * (l.percentBp ?? 0)) / 10000));
  const bpTotal = percent.reduce((s, l) => s + (l.percentBp ?? 0), 0);
  let left = bpTotal === 10000 ? remainderCents - raw.reduce((s, a) => s + a, 0) : 0;
  const lines: ShareLine[] = [
    ...fixed.map((l) => ({ ...l, amountCents: fixedPaid ? l.fixedCents ?? 0 : 0 })),
    ...percent.map((l, i) => {
      const extra = left > 0 ? 1 : 0;
      left -= extra;
      return { ...l, amountCents: raw[i]! + extra };
    }),
  ];
  return {
    deliveryId: d.id,
    profitCents,
    fixedTotalCents,
    shortfall,
    fixedPaid,
    choiceBy: choice?.by ?? null,
    remainderCents,
    lines,
    totalCents: lines.reduce((s, l) => s + l.amountCents, 0),
  };
}

/** Shares of every settled truck, by delivery id. */
export function allDeliveryShares(state: State): Map<string, DeliveryShares> {
  const out = new Map<string, DeliveryShares>();
  if (!state.share_rule.length) return out;
  const stock = stockSummary(state);
  const loaderPay = deliveryLoaderPay(state);
  for (const d of live(state.delivery)) {
    if (d.status !== 'settled') continue;
    const r = deliveryResult(d, stock, loaderPay);
    if (r.marginCents == null) continue;
    const s = splitProfit(state, d, r.marginCents);
    if (s) out.set(d.id, s);
  }
  return out;
}

export interface ShareholderBalance {
  shareholderId: string;
  earnedCents: number;
  paidCents: number;
  /** Earned − paid out. */
  owedCents: number;
  /** Their share in the plan in force now, or null when they have none. */
  current: SharePlanLine | null;
}

/** Each shareholder's earned, paid out and still owed. */
export function shareholderBalances(state: State): ShareholderBalance[] {
  const earned = new Map<string, number>();
  for (const s of allDeliveryShares(state).values()) {
    for (const l of s.lines) earned.set(l.shareholderId, (earned.get(l.shareholderId) ?? 0) + l.amountCents);
  }
  const paid = new Map<string, number>();
  for (const e of live(state.money_entry)) {
    if (e.category !== 'share_payout' || !e.linkId) continue;
    paid.set(e.linkId, (paid.get(e.linkId) ?? 0) + e.amountCents);
  }
  const plan = currentSharePlan(state);
  return state.shareholder.map((h) => {
    const earnedCents = earned.get(h.id) ?? 0;
    const paidCents = paid.get(h.id) ?? 0;
    return {
      shareholderId: h.id,
      earnedCents,
      paidCents,
      owedCents: earnedCents - paidCents,
      current: plan?.lines.find((l) => l.shareholderId === h.id) ?? null,
    };
  });
}

export function shareholderOwed(state: State, shareholderId: string): number {
  return shareholderBalances(state).find((b) => b.shareholderId === shareholderId)?.owedCents ?? 0;
}
