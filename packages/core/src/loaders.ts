/**
 * Loaders at the site tablet: their taps (time in, lunch, short break, back,
 * time out) become days worked, and each day is paid at the daily rate the
 * loader had accepted before they timed in. A day is a Manila date with a
 * time in; loaders are on call and paid per day, so hours do not change pay.
 */
import { openAdvancesFor } from './advances';
import { setting } from './dashboard';
import { daysBetween, manilaDate } from './time';
import { live, type State, type TimeLog, type TimeType, type Worker } from './types';
import { acceptedRateAt, workerPay } from './workers';

export type LoaderStatus = 'off' | 'working' | 'lunch' | 'break';

/** Which taps make sense next, given where the loader is. */
export const NEXT_TAPS: Record<LoaderStatus, readonly TimeType[]> = {
  off: ['in'],
  working: ['lunch', 'break', 'out'],
  lunch: ['back', 'out'],
  break: ['back', 'out'],
};

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

/** 1 = Monday … 7 = Sunday. */
export function isoWeekday(date: string): number {
  const d = new Date(`${date}T00:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/** First day of the pay week that holds `date`. `startDay` is 1 (Monday) … 7 (Sunday). */
export function weekStartFor(date: string, startDay: number): string {
  return addDays(date, -((isoWeekday(date) - startDay + 7) % 7));
}

/** The pay week that holds `date`, using the owners' setting. */
export function payWeekOf(state: Pick<State, 'setting'>, date: string): { start: string; end: string } {
  const start = weekStartFor(date, setting(state, 'pay_week_start') || 1);
  return { start, end: addDays(start, 6) };
}

function sortLogs(logs: TimeLog[]): TimeLog[] {
  return logs.sort((a, b) => a.at.localeCompare(b.at) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/** A loader's live taps on one Manila date, in time order. */
export function logsOn(state: Pick<State, 'time_log'>, workerId: string, date: string): TimeLog[] {
  return sortLogs(live(state.time_log).filter((l) => l.workerId === workerId && manilaDate(l.at) === date));
}

/** Where a loader is at a moment, from that day's taps up to then. */
export function loaderStatus(state: Pick<State, 'time_log'>, workerId: string, atIso: string): LoaderStatus {
  const t = Date.parse(atIso);
  const logs = logsOn(state, workerId, manilaDate(atIso)).filter((l) => Date.parse(l.at) <= t);
  const last = logs[logs.length - 1];
  if (!last || last.type === 'out') return 'off';
  if (last.type === 'lunch') return 'lunch';
  if (last.type === 'break') return 'break';
  return 'working';
}

export interface WorkDay {
  date: string;
  /** First time in that day. */
  inAt: string;
  /** Last time out, or null if the loader never timed out. */
  outAt: string | null;
  /** Minutes on site from the first time in to the last time out (null without a time out). */
  minutesOnSite: number | null;
  lunchMinutes: number;
  breakMinutes: number;
  /** Rate in effect at the first time in; 0 if none was accepted (the tablet does not allow that). */
  rateCents: number;
  rateId: string | null;
}

/** Days a loader worked between two dates (inclusive), oldest first. */
export function workDays(state: Pick<State, 'time_log' | 'worker_rate'>, workerId: string, from: string, to: string): WorkDay[] {
  const byDate = new Map<string, TimeLog[]>();
  for (const l of live(state.time_log)) {
    if (l.workerId !== workerId) continue;
    const d = manilaDate(l.at);
    if (d < from || d > to) continue;
    const list = byDate.get(d) ?? [];
    list.push(l);
    byDate.set(d, list);
  }
  const out: WorkDay[] = [];
  for (const [date, raw] of [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const logs = sortLogs(raw);
    const firstIn = logs.find((l) => l.type === 'in');
    if (!firstIn) continue;
    const outs = logs.filter((l) => l.type === 'out');
    const lastOut = outs[outs.length - 1] ?? null;
    let lunch = 0;
    let brk = 0;
    let pausedAt: { type: 'lunch' | 'break'; t: number } | null = null;
    for (const l of logs) {
      const t = Date.parse(l.at);
      if (l.type === 'lunch' || l.type === 'break') pausedAt = { type: l.type, t };
      else if (pausedAt && (l.type === 'back' || l.type === 'out')) {
        const m = Math.round((t - pausedAt.t) / 60000);
        if (pausedAt.type === 'lunch') lunch += m;
        else brk += m;
        pausedAt = null;
      }
    }
    const rate = acceptedRateAt(state, workerId, firstIn.at);
    out.push({
      date,
      inAt: firstIn.at,
      outAt: lastOut?.at ?? null,
      minutesOnSite: lastOut ? Math.round((Date.parse(lastOut.at) - Date.parse(firstIn.at)) / 60000) : null,
      lunchMinutes: lunch,
      breakMinutes: brk,
      rateCents: rate?.payType === 'daily' ? rate.rateCents : 0,
      rateId: rate?.id ?? null,
    });
  }
  return out;
}

/** Pay a loader earned from days worked, all time or within dates. */
export function loaderEarned(state: Pick<State, 'time_log' | 'worker_rate'>, workerId: string, from = '0000-01-01', to = '9999-12-31'): number {
  return workDays(state, workerId, from, to).reduce((s, d) => s + d.rateCents, 0);
}

export interface PaySheetRow {
  worker: Worker;
  days: WorkDay[];
  /** Haulers: kilos weighed on pickups they hauled this week. */
  hauledG: number;
  pickups: number;
  /** Earned this week: days × each day's accepted rate, or hauling pay. */
  earnedCents: number;
  /** Already paid on payslips for this week (gross). */
  paidCents: number;
  /** Still to pay for this week. */
  dueCents: number;
  /** What the worker owes on advances repaid from pay (interest included). */
  advanceOwedCents: number;
  /** Taken off this payment for advances. */
  advanceDeductCents: number;
  /** Cash to hand over. */
  netCents: number;
  /** Days without a time out, for the manager to check. */
  noTimeOut: string[];
  /** Days without an accepted daily rate (paid ₱0 until fixed). */
  noRate: string[];
}

/**
 * The weekly pay sheet: loaders are paid days × the daily rate they accepted;
 * haulers ₱0.20 (or their accepted rate) per kilo on the pickups they hauled.
 * Advances repaid from pay are taken off. What was already paid for the week
 * is not paid again, and no one is paid past what they have earned overall.
 */
export function paySheet(state: State, weekStart: string, nowIso: string): PaySheetRow[] {
  const weekEnd = addDays(weekStart, 6);
  const overall = new Map(workerPay(state, nowIso).map((w) => [w.worker.id, w]));
  const slips = live(state.payslip).filter((p) => p.weekStart === weekStart);
  const rows: PaySheetRow[] = [];
  for (const worker of state.worker) {
    let days: WorkDay[] = [];
    let hauledG = 0;
    let pickups = 0;
    let earnedCents = 0;
    if (worker.kind === 'loader') {
      days = workDays(state, worker.id, weekStart, weekEnd);
      earnedCents = days.reduce((s, d) => s + d.rateCents, 0);
    } else {
      for (const p of live(state.purchase)) {
        if (p.haulerId !== worker.id) continue;
        const d = manilaDate(p.createdAt);
        if (d < weekStart || d > weekEnd) continue;
        hauledG += p.grossG;
        pickups++;
        earnedCents += p.haulCents;
      }
    }
    const paidCents = slips.filter((p) => p.workerId === worker.id).reduce((s, p) => s + p.grossCents, 0);
    const overallDue = overall.get(worker.id)?.dueCents ?? 0;
    const dueCents = Math.max(0, Math.min(earnedCents - paidCents, overallDue));
    const advanceOwedCents = openAdvancesFor(state, 'worker', worker.id, 'pay', nowIso).reduce((s, b) => s + b.balanceCents, 0);
    const advanceDeductCents = Math.min(advanceOwedCents, dueCents);
    if (!earnedCents && !paidCents) continue;
    rows.push({
      worker,
      days,
      hauledG,
      pickups,
      earnedCents,
      paidCents,
      dueCents,
      advanceOwedCents,
      advanceDeductCents,
      netCents: dueCents - advanceDeductCents,
      noTimeOut: days.filter((d) => !d.outAt).map((d) => d.date),
      noRate: days.filter((d) => !d.rateCents).map((d) => d.date),
    });
  }
  return rows.sort((a, b) => a.worker.kind.localeCompare(b.worker.kind) || a.worker.name.localeCompare(b.worker.name));
}

export interface MyRecord {
  weekStart: string;
  weekEnd: string;
  daysWorked: number;
  /** Pay earned so far this pay week (before any advance is taken off). */
  earnedCents: number;
  /** Still owed on all of the loader's advances, interest included. */
  advanceOwedCents: number;
  /** The accepted daily rate now. */
  rateCents: number | null;
}

/** What a loader sees on the tablet's read-only My record screen. */
export function myRecord(state: Pick<State, 'time_log' | 'worker_rate' | 'setting' | 'advance' | 'advance_repayment'>, workerId: string, nowIso: string): MyRecord {
  const week = payWeekOf(state, manilaDate(nowIso));
  const days = workDays(state, workerId, week.start, week.end);
  const rate = acceptedRateAt(state, workerId, nowIso);
  return {
    weekStart: week.start,
    weekEnd: week.end,
    daysWorked: days.length,
    earnedCents: days.reduce((s, d) => s + d.rateCents, 0),
    advanceOwedCents: openAdvancesFor(state, 'worker', workerId, null, nowIso).reduce((s, b) => s + b.balanceCents, 0),
    rateCents: rate?.payType === 'daily' ? rate.rateCents : null,
  };
}

/** Loading jobs to show on the tablet: from yesterday to tomorrow, not voided. */
export function tabletJobs(state: Pick<State, 'loading_job'>, nowIso: string) {
  const today = manilaDate(nowIso);
  return live(state.loading_job)
    .filter((j) => Math.abs(daysBetween(today, j.date)) <= 1)
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
}

/** Loader days that ended without a time out, before today. */
export function missingTimeOuts(state: Pick<State, 'time_log' | 'worker' | 'worker_rate'>, nowIso: string, lookBackDays = 14): { workerId: string; date: string }[] {
  const today = manilaDate(nowIso);
  const from = addDays(today, -lookBackDays);
  const out: { workerId: string; date: string }[] = [];
  for (const w of state.worker) {
    if (w.kind !== 'loader') continue;
    for (const d of workDays(state, w.id, from, addDays(today, -1))) if (!d.outAt) out.push({ workerId: w.id, date: d.date });
  }
  return out;
}
