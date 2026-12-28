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
import { ReadBack, TopBar, errorKey } from '../ui/ui';

type Kind = 'cash' | 'stock' | 'purchases' | 'deliveries' | 'advances' | 'profit' | 'health' | 'prices' | 'price_log' | 'deleted';

/** Deleting goes in this order, so a payback goes before its advance. */
const DELETE_ORDER = ['money_entry', 'payslip', 'delivery', 'purchase', 'advance'] as const;

interface Row {
  id: string;
  main: string;
  side: string;
  sub: string;
  /** Extra detail shown only where there is room (iPad, computer), so a phone row stays short. */
  extra?: string;
  voided?: boolean;
  /** Set when this person (an owner) may delete the entry. */
  voidTarget?: 'purchase' | 'delivery' | 'money_entry' | 'advance' | 'payslip';
  /** What to delete when it is not the row itself (a pay line deletes its week's pay). */
  targetId?: string;
  /** Set when something is still owed on this advance: opens Paid back. */
  payBack?: unknown[];
  link?: unknown[];
}

/** The entries behind each number. Newest first. */
@Component({
  selector: 'app-list',
  imports: [TPipe, TopBar, RouterLink, ReadBack],
  template: `
    <app-top [title]="title()" [back]="step() !== 'list' ? backFn : null" />
    <main class="page wide">
      @if (step() === 'check') {
        <label class="q">
          <span class="q-text">{{ 'del.why' | t }}</span>
          <input class="search" [value]="reason()" (input)="reason.set($any($event.target).value)" />
        </label>
        <app-readback
          [sentence]="'del.sentence' | t: { n: picked().size }"
          [lines]="pickedLines()"
          [warnings]="[noUndo()]"
          [yesLabel]="'del.yes' | t"
          [error]="reason().trim() ? error() : ('del.need_why' | t)"
          [busy]="busy()"
          [blocked]="!reason().trim()"
          (yes)="deletePicked()"
          (no)="step.set('list')"
        />
      } @else if (step() === 'done') {
        @if (deletedCount()) {
          <p class="saved">{{ 'del.done' | t: { n: deletedCount() } }}</p>
        }
        @for (f of failed(); track f) {
          <p class="error">{{ f }}</p>
        }
        <button type="button" class="btn primary big" (click)="finish()">{{ 'common.done' | t }}</button>
      } @else {
      @if (canDelete()) {
        <div class="tool-row">
          @if (selecting()) {
            <span class="hint">{{ 'del.hint' | t }}</span>
            <button type="button" class="btn small" (click)="stopSelect()">{{ 'del.stop' | t }}</button>
          } @else {
            <button type="button" class="btn small" (click)="selecting.set(true)">{{ 'del.select' | t }}</button>
          }
        </div>
      }
      @for (s of summaryMain(); track s.label) {
        <div class="line" [class.strong]="s.strong">
          <span>{{ s.label }}</span>
          <span>{{ s.value }}</span>
        </div>
      }
      @if (summaryMore().length) {
        <!-- The other totals wait behind a tap, so the list starts near the top. -->
        <details class="more-details">
          <summary>{{ 'list.details' | t }}</summary>
          @for (s of summaryMore(); track s.label) {
            <div class="line">
              <span>{{ s.label }}</span>
              <span>{{ s.value }}</span>
            </div>
          }
        </details>
      }
      <ul class="rows">
        @for (r of rows(); track r.id) {
          <li [class.voided]="r.voided" [class.picked]="picked().has(r.id)">
            <div class="row-main">
              @if (selecting() && r.voidTarget) {
                <input class="pick-box" type="checkbox" [attr.aria-label]="'del.pick' | t" [checked]="picked().has(r.id)" (change)="toggle(r.id)" />
              }
              @if (r.link) {
                <a [routerLink]="r.link">{{ r.main }}</a>
              } @else {
                <span>{{ r.main }}</span>
              }
              <strong>{{ r.side }}</strong>
            </div>
            <small>{{ r.sub }}@if (r.extra) {<span class="wide-only"> · {{ r.extra }}</span>}</small>
            @if (r.payBack) {
              <a class="btn small" [routerLink]="r.payBack">{{ 'pb.btn' | t }}</a>
            }
          </li>
        } @empty {
          <li>{{ 'list.empty' | t }}</li>
        }
      </ul>
      @if (error()) {
        <p class="error">{{ error() }}</p>
      }
      @if (selecting() && picked().size) {
        <div class="del-bar">
          <button type="button" class="btn no big" (click)="error.set(''); step.set('check')">{{ 'del.go' | t: { n: picked().size } }}</button>
        </div>
      }
      }
    </main>
  `,
})
export class ListPage {
  readonly kind = input.required<Kind>();
  private books = inject(BooksService);
  private session = inject(SessionService);
  private i18n = inject(I18n);
  readonly reason = signal('');
  readonly error = signal('');

  readonly title = computed(() => this.i18n.t(`list.${this.kind()}` as Key));
  readonly isOwner = computed(() => this.session.me()?.role === 'owner');

  // ---- owners delete chosen entries -----------------------------------------
  readonly step = signal<'list' | 'check' | 'done'>('list');
  readonly selecting = signal(false);
  readonly picked = signal<ReadonlySet<string>>(new Set());
  readonly busy = signal(false);
  readonly deletedCount = signal(0);
  readonly failed = signal<string[]>([]);
  readonly backFn = () => this.step.set('list');
  /** Owners can tick entries on these lists and delete just those. */
  readonly canDelete = computed(() => this.isOwner() && this.kind() !== 'deleted' && this.rows().some((r) => r.voidTarget));
  readonly pickedRows = computed(() => this.rows().filter((r) => this.picked().has(r.id) && r.voidTarget));
  readonly pickedLines = computed(() => this.pickedRows().map((r) => ({ label: r.main, value: r.side })));

  toggle(id: string) {
    const next = new Set(this.picked());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.picked.set(next);
  }

  stopSelect() {
    this.selecting.set(false);
    this.picked.set(new Set());
  }

  finish() {
    this.stopSelect();
    this.step.set('list');
  }

  async deletePicked() {
    const rows = [...this.pickedRows()].sort((a, b) => DELETE_ORDER.indexOf(a.voidTarget as never) - DELETE_ORDER.indexOf(b.voidTarget as never));
    const why = this.reason().trim();
    if (!why) return;
    this.busy.set(true);
    let done = 0;
    const failed: string[] = [];
    for (const r of rows) {
      const res = await this.books.submit('erase', { target: r.voidTarget, targetId: r.targetId ?? r.id, reason: why });
      if (res.ok) done++;
      else failed.push(this.i18n.t('del.failed', { what: `${r.main} ${r.side}`.trim(), why: this.i18n.t(errorKey(res.error)) }));
    }
    this.busy.set(false);
    this.deletedCount.set(done);
    this.failed.set(failed);
    this.reason.set('');
    this.step.set('done');
  }

  readonly noUndo = computed(() => this.i18n.t('del.no_undo'));

  /** Only owners delete (Jomz: critical entries are the owners' alone); the server refuses anyone else. */
  private canVoid(_createdBy?: string, _createdAt?: string): boolean {
    return this.isOwner();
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

  /** The main totals stay in view; when there are both, the other lines fold under Details. */
  readonly summaryMain = computed(() => {
    const all = this.summary();
    return all.some((x) => x.strong) ? all.filter((x) => x.strong) : all;
  });
  readonly summaryMore = computed(() => {
    const all = this.summary();
    return all.some((x) => x.strong) ? all.filter((x) => !x.strong) : [];
  });

  /** Deleted entries leave the lists; owners see them under Deleted entries. */
  readonly rows = computed<Row[]>(() => (this.kind() === 'deleted' ? this.allRows() : this.allRows().filter((r) => !r.voided)));

  private readonly allRows = computed<Row[]>(() => {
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
              main: `${t(`cat.${e.category}` as Key)}${e.linkType === 'shareholder' ? ` · ${nameOf(s, e.linkId)}` : ''}${e.note ? ` · ${e.note}` : ''}`,
              side: l.effectCents ? `${l.effectCents > 0 ? '+' : '−'}${pesos(Math.abs(l.effectCents))}` : pesos(e.amountCents),
              sub: `${dateTime(e.date)} · ${who}`,
              extra: t('list.balance', { amount: pesos(l.runningCents) }),
              // A cash payback can go on its own; other linked lines go with their purchase, sale or advance.
              // A cash line goes on its own, but a sale or purchase payment goes with its sale or purchase,
              // and a week's pay line deletes that week's pay.
              ...(!this.canVoid()
                ? {}
                : e.linkType === 'payslip'
                  ? { voidTarget: 'payslip' as const, targetId: e.linkId! }
                  : !e.linkType || e.linkType === 'worker' || e.linkType === 'shareholder' || e.category === 'advance_repaid' || (e.linkType === 'delivery' && e.category === 'hauling')
                    ? { voidTarget: 'money_entry' as const }
                    : {}),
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
            sub: `${dateTime(p.createdAt)} · ${pesos(p.amountCents)}${p.voidReason ? ` · ${t('list.voided', { why: p.voidReason })}` : ''}`,
            extra: `${t(p.mode === 'pickup' ? 'buy.pickup' : 'buy.delivered')} · ${pct(p.moistureTenths)} · ${perKg(p.priceCentsPerKg)}${p.haulerId ? ` · ${nameOf(s, p.haulerId)}` : ''}`,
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
            // On a phone: status, day and profit, plus any missing weight; the rest where there is room.
            const parts = [status, d.plannedDate ? date(d.plannedDate) : '', d.loadedAt ? dateTime(d.loadedAt) : ''];
            const extra: string[] = [];
            if (d.status === 'settled') {
              if (r.marginCents != null) parts.push(t('list.margin', { amount: pesos(r.marginCents) }));
              if (r.unexplainedG != null && r.unexplainedG > 0) parts.push(t('list.unexplained', { kg: kg(r.unexplainedG) }));
              extra.push(t('list.buyer_kg', { kg: kg(d.buyerGrossG ?? 0) }), t('list.received', { amount: pesos(d.receivedCents ?? 0) }));
            }
            if (d.voidReason) parts.push(t('list.voided', { why: d.voidReason }));
            return {
              id: d.id,
              main: `${d.ticketNo} · ${nameOf(s, d.buyerId)}`,
              side: d.loadedG != null ? kg(d.loadedG) : d.targetKg ? `${d.targetKg} kg` : '',
              sub: parts.filter(Boolean).join(' · '),
              extra: extra.join(' · '),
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
      case 'deleted':
        return this.isOwner() ? this.deletedRows(s) : [];
      case 'health':
        return healthIndicators(s, now).map((h) => ({ id: h.key, main: t(`health.${h.key}` as Key), side: this.healthValue(h), sub: t(`dot.${h.dot}` as Key) }));
      default:
        return [];
    }
  });

  /** The deletion log, newest first: what was deleted, by whom, when and why. Owners only. */
  private deletedRows(s: ReturnType<BooksService['state']>): Row[] {
    const t = (k: Key, p?: Record<string, string | number>) => this.i18n.t(k, p);
    const by = (r: { voidedAt: string | null; voidedBy: string | null; voidReason: string | null }) =>
      `${t('del.by', { name: nameOf(s, r.voidedBy), date: dateTime(r.voidedAt!) })}${r.voidReason ? ` · ${r.voidReason}` : ''}`;
    const out: (Row & { at: string })[] = [];
    const kindKey: Record<string, Key> = {
      purchase: 'del.k_purchase',
      delivery: 'del.k_delivery',
      advance: 'del.k_advance',
      payslip: 'del.k_payslip',
      pay_adjustment: 'del.k_pay_adjustment',
    };
    for (const l of s.deletion_log ?? [])
      out.push({
        id: l.id,
        at: l.deletedAt,
        main: `${kindKey[l.tableName] ? t(kindKey[l.tableName]) : t(`cat.${l.kind}` as Key)} · ${l.summary}`,
        side: '',
        sub: `${l.entryAt ? `${dateTime(l.entryAt)} · ` : ''}${t('del.by', { name: nameOf(s, l.deletedBy), date: dateTime(l.deletedAt) })} · ${l.reason}`,
      });
    // Entries marked a mistake before deleting erased them still show, as they were.
    for (const p of s.purchase.filter((x) => x.voidedAt))
      out.push({ id: p.id, at: p.voidedAt!, main: `${t('del.k_purchase')} · ${p.ticketNo} · ${nameOf(s, p.farmerId)}`, side: `${kg(p.grossG)} · ${pesos(p.amountCents)}`, sub: `${dateTime(p.createdAt)} · ${by(p)}` });
    for (const d of s.delivery.filter((x) => x.voidedAt))
      out.push({ id: d.id, at: d.voidedAt!, main: `${t('del.k_delivery')} · ${d.ticketNo} · ${nameOf(s, d.buyerId)}`, side: d.loadedG != null ? kg(d.loadedG) : '', sub: `${dateTime(d.createdAt)} · ${by(d)}` });
    for (const e of s.money_entry.filter((x) => x.voidedAt && (!x.linkType || x.linkType === 'worker' || x.linkType === 'shareholder' || x.category === 'advance_repaid')))
      out.push({ id: e.id, at: e.voidedAt!, main: `${t(`cat.${e.category}` as Key)}${e.linkType === 'shareholder' ? ` · ${nameOf(s, e.linkId)}` : ''}${e.note ? ` · ${e.note}` : ''}`, side: pesos(e.amountCents), sub: `${dateTime(e.date)} · ${by(e)}` });
    for (const a of s.advance.filter((x) => x.voidedAt))
      out.push({ id: a.id, at: a.voidedAt!, main: `${t('del.k_advance')} · ${nameOf(s, a.partyId)}`, side: pesos(a.amountCents), sub: `${dateTime(a.createdAt)} · ${by(a)}` });
    for (const l of s.time_log.filter((x) => x.voidedAt))
      out.push({ id: l.id, at: l.voidedAt!, main: `${t('del.k_tap')} · ${nameOf(s, l.workerId)}`, side: t(`tab.${l.type}` as Key), sub: `${dateTime(l.at)} · ${by(l)}` });
    for (const p of s.payslip.filter((x) => x.voidedAt))
      out.push({ id: p.id, at: p.voidedAt!, main: `${t('del.k_pay')} · ${nameOf(s, p.workerId)}`, side: pesos(p.netCents), sub: `${date(p.weekStart)} · ${by(p)}` });
    return out.sort((a, b) => b.at.localeCompare(a.at));
  }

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
}
