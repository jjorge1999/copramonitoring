import { Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { alerts, bigNumbers, buyPriceAt, holderBalance, live, manilaDate, runChecks, stockSummary, type AlertKind } from '@copra/core';
import { BooksService } from '../core/books.service';
import type { Key } from '../core/dict';
import { dateTime, kg, perKg, pesos, weight } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { SessionService } from '../core/session.service';
import { nameOf } from '../core/names';
import { TONE_MARK, signTone, type Tone } from '../ui/ui';
import { FitText } from '../ui/fit';

interface Tile {
  label: Key;
  value: string;
  link: string;
  tone?: Tone;
}

const ALERT_LINK: Record<AlertKind, string> = {
  truckload_ready: '/deliver',
  request_pending: '/approvals',
  rate_to_accept: '/workers',
  advance_overdue: '/list/advances',
  cash_count_off: '/list/cash',
  check_failed: '/checks',
  price_not_set: '/price',
  delivery_to_settle: '/deliver',
  time_out_missing: '/loaders',
  stock_count_off: '/bodega',
  cash_not_counted: '/count',
  large_expense: '/summary',
};

@Component({
  selector: 'app-home',
  imports: [TPipe, RouterLink, FitText],
  template: `
    <main class="page home wide">
      <p class="who">
        {{ session.me()?.name }} ·
        @if (books.outbox().length) {
          <span class="pending">{{ 'home.pending' | t: { n: books.outbox().length } }}</span>
        } @else if (books.lastSync()) {
          <span>{{ 'home.updated' | t: { time: lastSync() } }}</span>
        }
        @if (!books.online()) {
          <span class="offline">{{ 'home.offline' | t }}</span>
        }
      </p>

      <section class="tiles">
        @for (tile of tiles(); track tile.label) {
          <a class="tile" data-fit-wide [class]="tile.tone ? 'tile tone-' + tile.tone : 'tile'" [routerLink]="tile.link">
            <span class="tile-value" [appFit]="tile.value">@if (tile.tone) {<span class="cue" aria-hidden="true">{{ mark[tile.tone] }}</span>}{{ tile.value }}</span>
            <span class="tile-label">{{ tile.label | t }}</span>
          </a>
        }
      </section>

      @for (h of toHandOver(); track h.id) {
        <a class="alert" [routerLink]="['/advance', h.id, 'sign']">{{ h.text }}</a>
      }
      @for (a of alertList(); track a.kind) {
        <a class="alert" [routerLink]="a.link">{{ a.text }}</a>
      }
      @if (books.problems().length) {
        <a class="alert bad" routerLink="/checks">{{ 'home.problems' | t: { n: books.problems().length } }}</a>
      }

      <nav class="actions">
        <a class="action buy" routerLink="/buy">{{ 'home.buy' | t }}</a>
        <a class="action deliver" routerLink="/deliver">{{ 'home.deliver' | t }}</a>
        <a class="action cash" routerLink="/cash-out">{{ 'home.cash_out' | t }}</a>
        <a class="action advance" routerLink="/advance">{{ 'home.advance' | t }}</a>
      </nav>

      <a class="check-line" [class.bad]="!checksOk()" routerLink="/checks">{{ (checksOk() ? 'home.checks_ok' : 'home.checks_bad') | t }}</a>
      <a class="btn big" routerLink="/more">{{ 'home.more' | t }}</a>
    </main>
  `,
})
export class HomePage {
  readonly books = inject(BooksService);
  readonly session = inject(SessionService);
  private i18n = inject(I18n);

  readonly mark = TONE_MARK;
  readonly lastSync = computed(() => (this.books.lastSync() ? dateTime(this.books.lastSync()!) : ''));

  readonly tiles = computed<Tile[]>(() => {
    const s = this.books.state();
    const now = new Date().toISOString();
    const me = this.session.me();
    if (this.session.isOwner()) {
      const n = bigNumbers(s, now);
      const overdue = alerts(s, now, me ? { id: me.id, role: me.role } : undefined).some((a) => a.kind === 'advance_overdue');
      return [
        { label: 'home.cash', value: pesos(n.cashCents), link: '/list/cash', tone: n.cashCents < 0 ? 'bad' : undefined },
        { label: 'home.stock', value: weight(n.stockG), link: '/list/stock' },
        { label: 'home.advances', value: pesos(n.advancesOwedCents), link: '/list/advances', tone: overdue ? 'warn' : undefined },
        { label: 'home.profit', value: pesos(n.profitThisMonthCents), link: '/list/profit', tone: signTone(n.profitThisMonthCents) },
      ];
    }
    // The manager sees their own cash, the stock, today's buying and the price.
    const today = manilaDate(now);
    const boughtToday = live(s.purchase)
      .filter((p) => manilaDate(p.createdAt) === today)
      .reduce((sum, p) => sum + p.grossG, 0);
    const price = buyPriceAt(s, now);
    const myCash = holderBalance(s.money_entry, me?.id ?? '');
    return [
      { label: 'home.my_cash', value: pesos(myCash), link: '/list/cash', tone: myCash < 0 ? 'bad' : undefined },
      { label: 'home.stock', value: weight(stockSummary(s).onHandG), link: '/list/stock' },
      { label: 'home.bought_today', value: weight(boughtToday), link: '/list/purchases' },
      { label: 'home.price', value: price ? perKg(price.centsPerKg) : '—', link: '/price' },
    ];
  });

  /** For the manager: approved advances to hand over, each taking the borrower's signature on this phone. */
  readonly toHandOver = computed(() => {
    if (this.session.me()?.role !== 'manager') return [];
    const s = this.books.state();
    return s.advance
      .filter((a) => a.status === 'approved' && !a.voidedAt)
      .map((a) => ({ id: a.id, text: this.i18n.t('home.to_hand_over', { name: nameOf(s, a.partyId), amount: pesos(a.amountCents) }) }));
  });

  readonly alertList = computed(() => {
    const s = this.books.state();
    const me = this.session.me();
    const list = alerts(s, new Date().toISOString(), me ? { id: me.id, role: me.role } : undefined);
    const byKind = new Map<AlertKind, (typeof list)[number][]>();
    for (const a of list) byKind.set(a.kind, [...(byKind.get(a.kind) ?? []), a]);
    return [...byKind.entries()].map(([kind, items]) => ({
      kind,
      link: ALERT_LINK[kind],
      text: this.i18n.t(`alert.${kind}` as Key, {
        n: items.length,
        kg: items[0]?.amount != null ? kg(items[0].amount) : '',
        amount: items[0]?.amount != null ? pesos(items[0].amount) : '',
      }),
    }));
  });

  readonly checksOk = computed(() => runChecks(this.books.state(), new Date().toISOString()).every((c) => c.ok || c.level === 'warn'));
}
