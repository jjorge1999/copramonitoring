import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  advanceBalances,
  buyingByMode,
  deliveryLoaderPay,
  cashBook,
  farmerPrices,
  deliveryResult,
  healthIndicators,
  holderBalances,
  live,
  manilaDate,
  manilaMonth,
  monthProfit,
  previousMonth,
  stockSummary,
  type Health,
} from '@copra/core';
import { BooksService } from '../core/books.service';
import type { Key } from '../core/dict';
import { date, dateTime, kg, perKg, pesos, pct } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { nameOf } from '../core/names';
import { SessionService } from '../core/session.service';
import { TopBar, errorKey } from '../ui/ui';

type Kind = 'cash' | 'stock' | 'purchases' | 'deliveries' | 'advances' | 'profit' | 'health' | 'prices' | 'price_log';

interface Row {
  id: string;
  main: string;
  side: string;
  sub: string;
  voided?: boolean;
  /** Set when this person may mark the entry a mistake. */
  voidTarget?: 'purchase' | 'delivery' | 'money_entry' | 'advance';
  /** Set when something is still owed on this advance: opens Paid back. */
  payBack?: unknown[];
  link?: unknown[];
}

/** The entries behind each number. Newest first. */
@Component({
  selector: 'app-list',
  imports: [TPipe, TopBar, RouterLink],
  template: `
    <app-top [title]="title()" />
    <main class="page wide">
      @for (s of summary(); track s.label) {
        <div class="line" [class.strong]="s.strong">
          <span>{{ s.label }}</span>
          <span>{{ s.value }}</span>
        </div>
      }
      <ul class="rows">
        @for (r of rows(); track r.id) {
          <li [class.voided]="r.voided">
            <div class="row-main">
              @if (r.link) {
                <a [routerLink]="r.link">{{ r.main }}</a>
              } @else {
                <span>{{ r.main }}</span>
              }
              <strong>{{ r.side }}</strong>
            </div>
            <small>{{ r.sub }}</small>
            @if (r.payBack) {
              <a class="btn small" [routerLink]="r.payBack">{{ 'pb.btn' | t }}</a>
            }
            @if (r.voidTarget && !r.voided) {
              @if (voiding() === r.id) {
                <div class="add-row">
                  <input class="search" [placeholder]="'list.why' | t" [value]="reason()" (input)="reason.set($any($event.target).value)" />
                  <button type="button" class="btn no" [disabled]="!reason().trim()" (click)="doVoid(r)">{{ 'list.mistake' | t }}</button>
                </div>
              } @else {
                <button type="button" class="btn small" (click)="voiding.set(r.id); reason.set('')">{{ 'list.mistake' | t }}</button>
              }
            }
          </li>
        } @empty {
          <li>{{ 'list.empty' | t }}</li>
        }
      </ul>
      @if (error()) {
        <p class="error">{{ error() }}</p>
      }
    </main>
  `,
})
export class ListPage {
  readonly kind = input.required<Kind>();
  private books = inject(BooksService);
  private session = inject(SessionService);
  private i18n = inject(I18n);
  readonly voiding = signal<string | null>(null);
  readonly reason = signal('');
  readonly error = signal('');

  readonly title = computed(() => this.i18n.t(`list.${this.kind()}` as Key));

  private canVoid(createdBy: string, createdAt: string): boolean {
    const me = this.session.me();
    if (!me) return false;
    return me.role === 'owner' || (createdBy === me.id && manilaDate(createdAt) === manilaDate(new Date().toISOString()));
  }

  readonly summary = computed(() => {
    const s = this.books.state();
    const now = new Date().toISOString();
    const t = (k: Key, p?: Record<string, string | number>) => this.i18n.t(k, p);
    switch (this.kind()) {
      case 'cash': {
        const out = [...holderBalances(s.money_entry).entries()].map(([id, v]) => ({ label: t('list.holds', { name: nameOf(s, id) }), value: pesos(v), strong: false }));
        const total = out.length ? [...holderBalances(s.money_entry).values()].reduce((a, b) => a + b, 0) : 0;
        return [...out, { label: t('home.cash'), value: pesos(total), strong: true }];
      }
      case 'stock': {
        const st = stockSummary(s);
        return [
          { label: t('list.bought'), value: kg(st.boughtG), strong: false },
          { label: t('list.delivered'), value: kg(st.deliveredG), strong: false },
          ...(st.driedG ? [{ label: t('list.dried'), value: kg(st.driedG), strong: false }] : []),
          ...(st.countedG ? [{ label: t('list.count_diff'), value: kg(st.countedG), strong: false }] : []),
          { label: t('home.stock'), value: kg(st.onHandG), strong: true },
          { label: t('list.avg_cost'), value: perKg(st.avgCentsPerKg), strong: false },
          { label: t('list.stock_value'), value: pesos(st.valueCents), strong: false },
          { label: t('list.oldest'), value: st.oldestUnsoldAt ? date(st.oldestUnsoldAt) : '—', strong: false },
        ];
      }
      case 'profit': {
        const month = manilaMonth(now);
        const p = monthProfit(s, month);
        const last = monthProfit(s, previousMonth(month));
        return [
          { label: t('list.sales'), value: pesos(p.salesCents), strong: false },
          { label: t('list.copra_cost'), value: `−${pesos(p.copraCostCents)}`, strong: false },
          { label: t('list.trucking'), value: `−${pesos(p.haulingCents)}`, strong: false },
          { label: t('list.loader_pay'), value: `−${pesos(p.loaderPayCents)}`, strong: false },
          { label: t('list.expenses'), value: `−${pesos(p.expensesCents)}`, strong: false },
          { label: t('receipt.l_interest'), value: `+${pesos(p.interestCents)}`, strong: false },
          { label: t('home.profit'), value: pesos(p.profitCents), strong: true },
          { label: t('list.last_month'), value: pesos(last.profitCents), strong: false },
        ];
      }
      case 'prices': {
        // Pickup against delivered over the last 30 days: what was paid, and the real cost with hauling.
        const from = new Date(Date.now() - 30 * 86400000).toISOString();
        return buyingByMode(s, from).map((m) => ({
          label: t('list.mode_line', {
            mode: t(m.mode === 'pickup' ? 'buy.pickup' : 'buy.delivered'),
            kg: kg(m.grossG),
            price: m.pricePerNetKgCents != null ? perKg(m.pricePerNetKgCents) : '—',
            cost: m.costPerNetKgCents != null ? perKg(m.costPerNetKgCents) : '—',
          }),
          value: '',
          strong: false,
        }));
      }
      case 'advances':
        return [{ label: t('home.advances'), value: pesos(advanceBalances(s, now).reduce((a, b) => a + Math.max(0, b.balanceCents), 0)), strong: true }];
      default:
        return [];
    }
  });

  readonly rows = computed<Row[]>(() => {
    const s = this.books.state();
    const now = new Date().toISOString();
    const t = (k: Key, p?: Record<string, string | number>) => this.i18n.t(k, p);
    switch (this.kind()) {
      case 'cash':
        return cashBook(s.money_entry)
          .reverse()
          .map((l) => {
            const e = l.entry;
            const who = e.fromHolder && e.toHolder ? `${nameOf(s, e.fromHolder)} → ${nameOf(s, e.toHolder)}` : nameOf(s, e.fromHolder ?? e.toHolder);
            return {
              id: e.id,
              main: `${t(`cat.${e.category}` as Key)}${e.note ? ` · ${e.note}` : ''}`,
              side: l.effectCents ? `${l.effectCents > 0 ? '+' : '−'}${pesos(Math.abs(l.effectCents))}` : pesos(e.amountCents),
              sub: `${dateTime(e.date)} · ${who} · ${t('list.balance', { amount: pesos(l.runningCents) })}`,
              voidTarget: !e.linkType || e.linkType === 'worker' ? (this.canVoid(e.createdBy, e.createdAt) ? 'money_entry' : undefined) : undefined,
            };
          });
      case 'stock':
      case 'purchases':
        return [...s.purchase]
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map((p) => ({
            id: p.id,
            main: `${p.ticketNo} · ${nameOf(s, p.farmerId)}`,
            side: kg(p.grossG),
            sub: `${dateTime(p.createdAt)} · ${t(p.mode === 'pickup' ? 'buy.pickup' : 'buy.delivered')} · ${pct(p.moistureTenths)} · ${perKg(p.priceCentsPerKg)} · ${pesos(p.amountCents)}${p.haulerId ? ` · ${nameOf(s, p.haulerId)}` : ''}${p.voidReason ? ` · ${t('list.voided', { why: p.voidReason })}` : ''}`,
            voided: !!p.voidedAt,
            voidTarget: this.canVoid(p.createdBy, p.createdAt) ? 'purchase' : undefined,
            link: ['/receipt', 'purchase', p.id],
          }));
      case 'deliveries': {
        const st = stockSummary(s);
        const loaderPay = deliveryLoaderPay(s);
        return [...s.delivery]
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map((d) => {
            const r = deliveryResult(d, st, loaderPay);
            const status = t(`list.status_${d.status}` as Key);
            const parts = [status, d.plannedDate ? date(d.plannedDate) : '', d.loadedAt ? dateTime(d.loadedAt) : ''];
            if (d.status === 'settled') {
              parts.push(t('list.buyer_kg', { kg: kg(d.buyerGrossG ?? 0) }), t('list.received', { amount: pesos(d.receivedCents ?? 0) }));
              if (r.marginCents != null) parts.push(t('list.margin', { amount: pesos(r.marginCents) }));
              if (r.unexplainedG != null && r.unexplainedG > 0) parts.push(t('list.unexplained', { kg: kg(r.unexplainedG) }));
            }
            if (d.voidReason) parts.push(t('list.voided', { why: d.voidReason }));
            return {
              id: d.id,
              main: `${d.ticketNo} · ${nameOf(s, d.buyerId)}`,
              side: d.loadedG != null ? kg(d.loadedG) : d.targetKg ? `${d.targetKg} kg` : '',
              sub: parts.filter(Boolean).join(' · '),
              voided: !!d.voidedAt,
              voidTarget: this.canVoid(d.createdBy, d.createdAt) ? 'delivery' : undefined,
              link: d.status !== 'planned' ? ['/delivery', d.id] : undefined,
            };
          });
      }
      case 'advances': {
        const bal = new Map(advanceBalances(s, now).map((b) => [b.advance.id, b]));
        return [...s.advance]
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map((a) => {
            const b = bal.get(a.id);
            const status = b?.overdue ? t('list.overdue', { days: b.daysLate }) : b && b.balanceCents <= 0 ? t('pb.all_paid') : t(`list.adv_${a.status}` as Key);
            const repaid = live(s.advance_repayment).some((r) => r.advanceId === a.id);
            return {
              id: a.id,
              main: nameOf(s, a.partyId),
              side: b ? pesos(b.balanceCents) : pesos(a.amountCents),
              sub: `${pesos(a.amountCents)}${a.interestCents ? ` ${t('list.interest_added', { amount: pesos(a.interestCents) })}` : ''} · ${t('adv.l_due')}: ${date(a.dueDate)} · ${status}${a.voidReason ? ` · ${t('list.voided', { why: a.voidReason })}` : ''}`,
              voided: !!a.voidedAt,
              voidTarget: !repaid && this.canVoid(a.requestedBy, a.createdAt) ? 'advance' : undefined,
              link: a.status === 'active' ? ['/receipt', 'advance', a.id] : undefined,
              payBack: b && b.balanceCents > 0 && !a.voidedAt ? ['/paid-back', a.id] : undefined,
            };
          });
      }
      case 'profit':
        return live(s.delivery)
          .filter((d) => d.status === 'settled' && d.settledAt && manilaMonth(d.settledAt) === manilaMonth(now))
          .map((d) => {
            const r = deliveryResult(d, stockSummary(s), deliveryLoaderPay(s));
            return { id: d.id, main: `${d.ticketNo} · ${nameOf(s, d.buyerId)}`, side: pesos(r.marginCents ?? 0), sub: `${dateTime(d.settledAt!)} · ${t('list.received', { amount: pesos(d.receivedCents ?? 0) })}`, link: ['/delivery', d.id] };
          });
      case 'prices':
        return farmerPrices(s, now).map((f) => ({
          id: f.farmerId,
          main: nameOf(s, f.farmerId),
          side: t('list.farmer_prices', {
            delivered: f.deliveredCents != null ? perKg(f.deliveredCents) : '—',
            pickup: f.pickupCents != null ? perKg(f.pickupCents) : '—',
          }),
          sub: t('list.farmer_sub', {
            mode: t(f.usual === 'pickup' ? 'buy.pickup' : 'buy.delivered'),
            kg: kg(f.grossG),
            avg: f.avgPaidPerNetKgCents != null ? perKg(f.avgPaidPerNetKgCents) : '—',
            diff: f.vsDefaultCents != null ? `${f.vsDefaultCents >= 0 ? '+' : '−'}${perKg(Math.abs(f.vsDefaultCents))}` : '—',
          }),
          link: ['/list', 'price_log'],
        }));
      case 'price_log':
        return s.price_change
          .filter((c) => c.type === 'buy')
          .sort((a, b) => b.effectiveAt.localeCompare(a.effectiveAt))
          .map((c) => ({
            id: c.id,
            main: c.farmerId ? nameOf(s, c.farmerId) : t('buy.price_default'),
            side: perKg(c.centsPerKg),
            sub: `${dateTime(c.effectiveAt)} · ${t('list.price_set', { mode: t(c.mode === 'pickup' ? 'buy.pickup' : 'buy.delivered'), name: nameOf(s, c.changedBy) })}`,
          }));
      case 'health':
        return healthIndicators(s, now).map((h) => ({ id: h.key, main: t(`health.${h.key}` as Key), side: this.healthValue(h), sub: t(`dot.${h.dot}` as Key) }));
      default:
        return [];
    }
  });

  healthValue(h: Health): string {
    if (h.value == null) return '—';
    switch (h.unit) {
      case 'cents':
        return pesos(h.value);
      case 'cents_per_kg':
        return perKg(h.value);
      case 'grams':
        return kg(h.value);
      case 'days':
        return this.i18n.t('list.days', { n: h.value });
      case 'tenths':
        return pct(h.value);
    }
  }

  async doVoid(r: Row) {
    const res = await this.books.submit('void', { target: r.voidTarget, targetId: r.id, reason: this.reason().trim() });
    this.error.set(res.ok ? '' : this.i18n.t(errorKey(res.error)));
    this.voiding.set(null);
  }
}
