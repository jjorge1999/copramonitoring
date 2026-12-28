import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { alerts, bigNumbers, manilaMonth, monthProfit, buyPriceAt, holderBalance, live, manilaDate, runChecks, setting, stockSummary, weekStartFor, weeklySummary, type AlertKind } from '@copra/core';
import { BooksService } from '../core/books.service';
import type { Key } from '../core/dict';
import { dateTime, kg, perKg, pesos, weight } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { SessionService } from '../core/session.service';
import { nameOf } from '../core/names';
import { TONE_MARK, signTone, type Tone } from '../ui/ui';
import { NEWS_SEEN_KEY, newsVersion } from '../core/whats-new';
import { loadNews } from './whats-new.page';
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

/** This phone's choice to show the This month card open or folded. */
const MONTH_OPEN_KEY = 'copra.month_open';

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

      @if (news(); as n) {
        <!-- Once after an update: what changed, closed with one OK. -->
        <section class="card news-note">
          <p class="sentence">{{ 'news.note' | t }}</p>
          <ul class="news">
            @for (i of n.items; track i) {
              <li><strong>{{ i }}</strong></li>
            }
          </ul>
          <div class="yes-no">
            <a class="btn" routerLink="/whats-new" (click)="seenNews()">{{ 'news.more' | t }}</a>
            <button type="button" class="btn yes" (click)="seenNews()">{{ 'common.ok' | t }}</button>
          </div>
        </section>
      }
      <section class="tiles" data-fit-group>
        @for (tile of tiles(); track tile.label) {
          <a class="tile" [class]="tile.tone ? 'tile tone-' + tile.tone : 'tile'" [routerLink]="tile.link">
            <span class="tile-value" [appFit]="tile.value">@if (tile.tone) {<span class="cue" aria-hidden="true">{{ mark[tile.tone] }}</span>}{{ tile.value }}</span>
            <span class="tile-label">{{ tile.label | t }}</span>
          </a>
        }
      </section>

      <!-- Owners: where the profit comes from, so buying never reads as all expense. -->
      @if (month(); as m) {
        <section class="card month" [class.closed]="!monthOpen()">
          <button type="button" class="fold" [attr.aria-expanded]="monthOpen()" [attr.aria-label]="(monthOpen() ? 'home.month_close' : 'home.month_open') | t" (click)="toggleMonth()">
            <h2>{{ 'home.month' | t }}</h2>
            <span class="fold-arrow" aria-hidden="true">{{ monthOpen() ? '▾' : '▸' }}</span>
          </button>
          <dl class="readback">
            @if (monthOpen()) {
            <div class="line"><dt>{{ 'home.m_in' | t }}</dt><dd class="tone-good">+{{ pesos(m.salesCents) }}</dd></div>
            @if (m.interestCents) {
              <div class="line"><dt>{{ 'home.m_interest' | t }}</dt><dd class="tone-good">+{{ pesos(m.interestCents) }}</dd></div>
            }
            <div class="line"><dt>{{ 'home.m_cost' | t }}</dt><dd>−{{ pesos(m.copraCostCents) }}</dd></div>
            <div class="line"><dt>{{ 'home.m_other' | t }}</dt><dd>−{{ pesos(m.otherCents) }}</dd></div>
            }
            <div class="line strong"><dt>{{ 'home.m_profit' | t }}</dt><dd [class]="m.profitCents < 0 ? 'tone-bad' : 'tone-good'">{{ pesos(m.profitCents) }}</dd></div>
          </dl>
          @if (monthOpen()) {
            <p class="hint">{{ 'home.m_stock' | t: { kg: weight(m.stockG), amount: pesos(m.stockValueCents) } }}</p>
          }
        </section>
      }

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

      <!-- On an iPad held sideways or a computer, the room below shows this week and the latest buying. -->
      <section class="home-more-room">
        <div class="card">
          <h2>{{ 'sum.title' | t }}</h2>
          <dl class="readback">
            @for (l of week(); track l.label) {
              <div class="line"><dt>{{ l.label | t }}</dt><dd>{{ l.value }}</dd></div>
            }
          </dl>
          @if (session.isOwner()) {
            <a class="btn" routerLink="/summary">{{ 'home.see_week' | t }}</a>
          }
        </div>
        <div class="card">
          <h2>{{ 'home.latest' | t }}</h2>
          @if (latest().length) {
            <ul class="rows flat">
              @for (r of latest(); track r.id) {
                <li>
                  <div class="row-main"><span>{{ r.main }}</span><strong>{{ r.side }}</strong></div>
                  <small>{{ r.sub }}</small>
                </li>
              }
            </ul>
          } @else {
            <p class="muted">{{ 'home.latest_none' | t }}</p>
            <a class="btn" routerLink="/buy">{{ 'home.buy' | t }}</a>
          }
          @if (latest().length) {
            <a class="btn" routerLink="/list/purchases">{{ 'home.see_all' | t }}</a>
          }
        </div>
      </section>

      <a class="check-line" [class.bad]="!checksOk()" routerLink="/checks"><span class="check-icon" aria-hidden="true">{{ checksOk() ? '✓' : '!' }}</span><span class="check-text">{{ (checksOk() ? 'home.checks_ok' : 'home.checks_bad') | t }}</span></a>
      <a class="btn big home-more" routerLink="/more">{{ 'home.more' | t }}</a>
    </main>
  `,
})
export class HomePage {
  readonly pesos = pesos;
  readonly weight = weight;
  /** The newest What's new section, shown once per change. */
  readonly news = signal<{ version: string; items: string[] } | null>(null);
  private readonly loadNewsNote = loadNews().then((s) => {
    if (!s) return;
    const version = newsVersion(s);
    if (!version || localStorage.getItem(NEWS_SEEN_KEY) === version) return;
    const first = s.find((x) => x.items.length)!;
    this.news.set({ version, items: first.items.slice(0, 4).map((i) => i.lead || i.text) });
  });

  /** The This month card folds to its profit line; each phone remembers. */
  readonly monthOpen = signal(localStorage.getItem(MONTH_OPEN_KEY) !== '0');
  toggleMonth() {
    const open = !this.monthOpen();
    this.monthOpen.set(open);
    localStorage.setItem(MONTH_OPEN_KEY, open ? '1' : '0');
  }

  seenNews() {
    const n = this.news();
    if (n) localStorage.setItem(NEWS_SEEN_KEY, n.version);
    this.news.set(null);
  }

  readonly books = inject(BooksService);
  readonly session = inject(SessionService);
  private i18n = inject(I18n);

  readonly mark = TONE_MARK;
  readonly lastSync = computed(() => (this.books.lastSync() ? dateTime(this.books.lastSync()!) : ''));

  /** A few of this week's numbers, for the room on a wide screen. Owners see money; the manager sees the work. */
  readonly week = computed<{ label: Key; value: string }[]>(() => {
    const st = this.books.state();
    const now = new Date().toISOString();
    const w = weeklySummary(st, weekStartFor(manilaDate(now), setting(st, 'pay_week_start')), now);
    const common = [
      { label: 'sum.bought' as Key, value: weight(w.boughtG) },
      { label: 'sum.loaded' as Key, value: `${w.deliveriesLoaded} · ${weight(w.loadedG)}` },
      { label: 'sum.loader_days' as Key, value: String(w.loaderDays) },
    ];
    if (!this.session.isOwner()) return common;
    return [
      ...common,
      { label: 'sum.paid_farmers' as Key, value: pesos(w.paidFarmersCents) },
      { label: 'sum.received' as Key, value: pesos(w.receivedCents) },
      { label: 'sum.margin' as Key, value: pesos(w.marginCents) },
    ];
  });

  /** This month's money in and out, for the owners: income comes when a buyer pays for a truck. */
  readonly month = computed(() => {
    if (!this.session.isOwner()) return null;
    const s = this.books.state();
    const p = monthProfit(s, manilaMonth(new Date().toISOString()));
    const st = stockSummary(s);
    return {
      salesCents: p.salesCents,
      interestCents: p.interestCents,
      copraCostCents: p.copraCostCents,
      otherCents: p.haulingCents + p.loaderPayCents + p.expensesCents,
      profitCents: p.profitCents,
      stockG: st.onHandG,
      stockValueCents: st.valueCents,
    };
  });

  /** The latest buying tickets, newest first. */
  readonly latest = computed(() => {
    const s = this.books.state();
    return live(s.purchase)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 5)
      .map((p) => ({ id: p.id, main: `${p.ticketNo} · ${nameOf(s, p.farmerId)}`, side: weight(p.grossG), sub: `${dateTime(p.createdAt)} · ${pesos(p.amountCents)}` }));
  });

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
