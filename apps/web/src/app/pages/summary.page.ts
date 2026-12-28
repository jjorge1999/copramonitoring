import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { addDays, handlerCash, manilaDate, manilaMonth, pcaSummary, previousMonth, setting, weekStartFor, weeklySummary } from '@copra/core';
import { BooksService } from '../core/books.service';
import { shareText } from '../core/bt-printer';
import type { Key } from '../core/dict';
import { date, kg, perKg, pesos, pct, weight } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { nameOf } from '../core/names';
import { TONE_MARK, TopBar, signTone, type Tone } from '../ui/ui';
import { FitText } from '../ui/fit';

interface Line {
  label: Key;
  now: string;
  before: string;
  strong?: boolean;
  /** What this week's number means: money in, money out, or something to look at. */
  tone?: Tone;
}

/** The owners' week on one page, with last week beside it, and the cash each person holds. Printable. */
@Component({
  selector: 'app-summary',
  imports: [TPipe, TopBar, RouterLink, FitText],
  template: `
    <app-top [title]="'sum.title' | t" />
    <main class="page wide">
      <div class="langs no-print">
        <button type="button" class="chip" (click)="offset.set(offset() - 1)">{{ 'sum.prev' | t }}</button>
        <button type="button" class="chip" [disabled]="offset() >= 0" (click)="offset.set(offset() + 1)">{{ 'sum.next' | t }}</button>
      </div>
      <p class="q-text">{{ 'sum.week' | t: { from: date(s().weekStart), to: date(s().weekEnd) } }}</p>

      <table class="sum">
        <thead>
          <tr>
            <th></th>
            <th>{{ 'sum.this_week' | t }}</th>
            <th>{{ 'sum.last_week' | t }}</th>
          </tr>
        </thead>
        <tbody>
          @for (l of lines(); track l.label) {
            <tr [class.strong]="l.strong">
              <th scope="row">{{ l.label | t }}</th>
              <td [class]="l.tone ? 'tone-' + l.tone : ''"><span class="fit" [appFit]="l.now" [fitMin]="12">@if (l.tone) {<span class="cue" aria-hidden="true">{{ mark[l.tone] }}</span>}{{ l.now }}</span></td>
              <td><span class="fit" [appFit]="l.before" [fitMin]="12">{{ l.before }}</span></td>
            </tr>
          }
        </tbody>
      </table>

      @if (s().expensesByCategory.length) {
        <h2>{{ 'sum.costs' | t }}</h2>
        <dl class="readback">
          @for (e of s().expensesByCategory; track e.category) {
            <div class="line"><dt>{{ catKey(e.category) | t }}</dt><dd>{{ pesos(e.cents) }}</dd></div>
          }
        </dl>
      }

      @if (s().largeExpenses.length) {
        <h2>{{ 'sum.large' | t: { amount: pesos(limit()) } }}</h2>
        <ul class="rows">
          @for (e of s().largeExpenses; track e.id) {
            <li>
              <div class="row-main">
                <span>{{ date(e.date) }} · {{ catKey(e.category) | t }}</span>
                <strong>{{ pesos(e.amountCents) }}</strong>
              </div>
              <small>{{ name(e.createdBy) }}@if (e.note) { · {{ e.note }} }</small>
            </li>
          }
        </ul>
      }

      <h2>{{ 'sum.cash_people' | t }}</h2>
      <ul class="rows">
        @for (h of cash(); track h.holderId) {
          <li>
            <div class="row-main">
              <span>{{ name(h.holderId) }}</span>
              <strong>{{ pesos(h.expectedCents) }}</strong>
            </div>
            <small [class.error]="h.countDue">
              @if (h.lastCountAt) {
                {{ 'sum.counted' | t: { date: date(h.lastCountAt), diff: pesos(h.lastCountDiffCents ?? 0) } }}
              } @else {
                {{ 'sum.never_counted' | t }}
              }
            </small>
          </li>
        } @empty {
          <li>{{ 'list.empty' | t }}</li>
        }
      </ul>

      @if (s().checksFailing.length) {
        <a class="btn big no-print" routerLink="/checks">{{ 'sum.checks_off' | t: { n: s().checksFailing.length } }}</a>
      } @else {
        <p class="saved">{{ 'sum.checks_ok' | t }}</p>
      }
      <button type="button" class="btn big no-print" (click)="print()">{{ 'common.print' | t }}</button>
      <button type="button" class="btn big no-print" (click)="share()">{{ 'share.send' | t }}</button>
      @if (shared(); as r) {
        <p class="no-print" [class.saved]="r !== 'failed'" [class.error]="r === 'failed'">{{ shareKey(r) | t }}</p>
      }
      <a class="btn big no-print" routerLink="/pca">{{ 'pca.title' | t }}</a>
    </main>
  `,
})
export class SummaryPage {
  readonly mark = TONE_MARK;
  private books = inject(BooksService);
  readonly i18n = inject(I18n);
  readonly date = date;
  readonly pesos = pesos;
  /** 0 is this week, −1 last week, and so on. */
  readonly offset = signal(0);

  private readonly now = new Date().toISOString();
  readonly weekStart = computed(() => {
    const st = this.books.state();
    return addDays(weekStartFor(manilaDate(this.now), setting(st, 'pay_week_start')), this.offset() * 7);
  });
  readonly s = computed(() => weeklySummary(this.books.state(), this.weekStart(), this.now));
  readonly before = computed(() => weeklySummary(this.books.state(), addDays(this.weekStart(), -7), this.now));
  readonly limit = computed(() => setting(this.books.state(), 'large_expense_cents'));
  readonly cash = computed(() => handlerCash(this.books.state(), this.now));

  readonly lines = computed<Line[]>(() => {
    const a = this.s();
    const b = this.before();
    const cost = (v: number | null) => (v == null ? '–' : perKg(v));
    const inn = (n: number): Tone | undefined => (n > 0 ? 'good' : undefined);
    const out = (n: number): Tone | undefined => (n > 0 ? 'bad' : undefined);
    const look = (n: number): Tone | undefined => (n > 0 ? 'warn' : undefined);
    return [
      { label: 'sum.bought', now: weight(a.boughtG), before: weight(b.boughtG) },
      { label: 'sum.paid_farmers', now: pesos(a.paidFarmersCents), before: pesos(b.paidFarmersCents), tone: out(a.paidFarmersCents) },
      { label: 'sum.cost_kg', now: cost(a.buyCostPerKgCents), before: cost(b.buyCostPerKgCents) },
      { label: 'sum.loaded', now: `${a.deliveriesLoaded} · ${weight(a.loadedG)}`, before: `${b.deliveriesLoaded} · ${weight(b.loadedG)}` },
      { label: 'sum.received', now: pesos(a.receivedCents), before: pesos(b.receivedCents), tone: inn(a.receivedCents) },
      { label: 'sum.margin', now: pesos(a.marginCents), before: pesos(b.marginCents), strong: true, tone: signTone(a.marginCents) },
      { label: 'sum.buyer_short', now: weight(a.buyerShortG), before: weight(b.buyerShortG), tone: look(a.buyerShortG) },
      { label: 'sum.dried_off', now: weight(a.driedOffG), before: weight(b.driedOffG) },
      { label: 'sum.count_diff', now: weight(a.countDiffG), before: weight(b.countDiffG), tone: a.countDiffG ? 'warn' : undefined },
      { label: 'sum.loader_days', now: `${a.loaderDays} · ${pesos(a.loaderPayEarnedCents)}`, before: `${b.loaderDays} · ${pesos(b.loaderPayEarnedCents)}`, tone: out(a.loaderPayEarnedCents) },
      { label: 'sum.hauling', now: pesos(a.haulingEarnedCents + a.truckingCents), before: pesos(b.haulingEarnedCents + b.truckingCents), tone: out(a.haulingEarnedCents + a.truckingCents) },
      { label: 'sum.adv_given', now: pesos(a.advancesGivenCents), before: pesos(b.advancesGivenCents), tone: out(a.advancesGivenCents) },
      { label: 'sum.adv_repaid', now: pesos(a.advancesRepaidCents), before: pesos(b.advancesRepaidCents), tone: inn(a.advancesRepaidCents) },
      { label: 'sum.interest', now: pesos(a.interestReceivedCents), before: pesos(b.interestReceivedCents), tone: inn(a.interestReceivedCents) },
      { label: 'sum.price_changes', now: String(a.priceChanges), before: String(b.priceChanges) },
      { label: 'sum.stock_end', now: weight(a.stockEndG), before: weight(b.stockEndG) },
      { label: 'sum.cash_end', now: pesos(a.cashEndCents), before: pesos(b.cashEndCents), strong: true, tone: a.cashEndCents < 0 ? 'bad' : undefined },
      { label: 'sum.adv_owed', now: `${pesos(a.advancesOwedCents)} · ${this.i18n.t('sum.overdue', { n: a.advancesOverdue })}`, before: '', tone: look(a.advancesOverdue) },
    ];
  });

  catKey(c: string): Key {
    return `cat.${c}` as Key;
  }

  readonly shared = signal<'shared' | 'copied' | 'failed' | null>(null);

  /** This week as plain text, for the family's chat. */
  shareTextNow(): string {
    const a = this.s();
    const out = [`${this.i18n.t('sum.title')}: ${this.i18n.t('sum.week', { from: date(a.weekStart), to: date(a.weekEnd) })}`];
    for (const l of this.lines()) out.push(`${this.i18n.t(l.label)}: ${l.now}`);
    for (const e of a.largeExpenses) out.push(`! ${this.i18n.t(this.catKey(e.category))} ${pesos(e.amountCents)} (${this.name(e.createdBy)})`);
    if (a.checksFailing.length) out.push(`! ${this.i18n.t('sum.checks_off', { n: a.checksFailing.length })}`);
    return out.join('\n');
  }

  shareKey(r: 'shared' | 'copied' | 'failed'): Key {
    return `share.${r}`;
  }

  async share() {
    this.shared.set(await shareText(this.shareTextNow()));
  }

  name(id: string): string {
    return nameOf(this.books.state(), id);
  }

  print() {
    window.print();
  }
}

/** What PCA asks a trader to declare each month: copra bought, sold and in stock. Printable. */
@Component({
  selector: 'app-pca',
  imports: [TPipe, TopBar],
  template: `
    <app-top [title]="'pca.title' | t" />
    <main class="page">
      <div class="langs no-print">
        <button type="button" class="chip" [class.on]="which() === 'this'" (click)="which.set('this')">{{ 'farm.this_month' | t }}</button>
        <button type="button" class="chip" [class.on]="which() === 'last'" (click)="which.set('last')">{{ 'farm.last_month' | t }}</button>
      </div>
      <p class="q-text">{{ 'pca.month' | t: { month: p().month } }}</p>
      <p>{{ 'pca.reg_no' | t }} ____________________</p>
      <dl class="readback">
        <div class="line"><dt>{{ 'pca.stock_start' | t }}</dt><dd>{{ kg(p().stockStartG) }}</dd></div>
        <div class="line"><dt>{{ 'pca.purchases' | t }}</dt><dd>{{ p().purchases }} · {{ 'pca.farmers' | t: { n: p().farmers } }}</dd></div>
        <div class="line"><dt>{{ 'pca.bought' | t }}</dt><dd>{{ kg(p().boughtG) }}</dd></div>
        <div class="line"><dt>{{ 'pca.bought_net' | t }}</dt><dd>{{ kg(p().boughtNetG) }}</dd></div>
        <div class="line"><dt>{{ 'pca.moisture' | t }}</dt><dd>{{ p().avgMoistureTenths == null ? '–' : pct(p().avgMoistureTenths!) }}</dd></div>
        <div class="line"><dt>{{ 'pca.value' | t }}</dt><dd>{{ pesos(p().amountCents) }}</dd></div>
        <div class="line"><dt>{{ 'pca.avg_price' | t }}</dt><dd>{{ p().avgPriceCentsPerKg == null ? '–' : perKg(p().avgPriceCentsPerKg!) }}</dd></div>
        <div class="line"><dt>{{ 'pca.sold' | t }}</dt><dd>{{ p().deliveries }} · {{ kg(p().deliveredG) }}</dd></div>
        <div class="line"><dt>{{ 'sum.dried_off' | t }}</dt><dd>{{ kg(p().driedOffG) }}</dd></div>
        <div class="line"><dt>{{ 'sum.count_diff' | t }}</dt><dd>{{ kg(p().countDiffG) }}</dd></div>
        <div class="line strong"><dt>{{ 'pca.stock_end' | t }}</dt><dd>{{ kg(p().stockEndG) }}</dd></div>
      </dl>
      <h2>{{ 'pca.by_buyer' | t }}</h2>
      <ul class="rows">
        @for (r of p().byBuyer; track r.buyerId) {
          <li>
            <div class="row-main">
              <span>{{ name(r.buyerId) }}</span>
              <strong>{{ kg(r.loadedG) }}</strong>
            </div>
            <small>{{ 'pca.buyer_line' | t: { n: r.deliveries, kg: kg(r.buyerNetG) } }}</small>
          </li>
        } @empty {
          <li>{{ 'list.empty' | t }}</li>
        }
      </ul>
      <p class="hint">{{ 'pca.hint' | t }}</p>
      <button type="button" class="btn big no-print" (click)="print()">{{ 'common.print' | t }}</button>
    </main>
  `,
})
export class PcaPage {
  private books = inject(BooksService);
  readonly kg = kg;
  readonly pesos = pesos;
  readonly pct = pct;
  readonly perKg = perKg;
  readonly which = signal<'this' | 'last'>('last');
  private readonly now = new Date().toISOString();
  readonly p = computed(() => {
    const m = manilaMonth(this.now);
    return pcaSummary(this.books.state(), this.which() === 'last' ? previousMonth(m) : m, this.now);
  });

  name(id: string): string {
    return nameOf(this.books.state(), id);
  }

  print() {
    window.print();
  }
}
