import { Component, computed, inject, signal } from '@angular/core';
import { addDays, manilaDate, paySheet, payWeekOf, type PaySheetRow } from '@copra/core';
import { BooksService } from '../core/books.service';
import { date, kg, pesos } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { ReadBack, TopBar, errorKey, type ReadLine } from '../ui/ui';

/**
 * The weekly pay sheet. Loaders: each day they timed in on the site tablet, at
 * the daily rate they had accepted. Haulers: the week's pickups at their rate
 * per kilo. Advances repaid from pay are taken off. Paying one person is one
 * tap and a plain read-back; the cash out and the advance repayment are
 * recorded with it. A week can be paid in parts: what was paid is not paid again.
 */
@Component({
  selector: 'app-pay',
  imports: [TPipe, TopBar, ReadBack],
  template: `
    <app-top [title]="'more.pay' | t" [back]="paying() ? backFn : null" />
    <main class="page wide">
      @if (!paying()) {
        <p class="sentence center">{{ 'pay.week' | t: { from: date(week().start), to: date(week().end) } }}</p>
        <div class="yes-no">
          <button type="button" class="btn" (click)="shift(-7)">‹ {{ 'pay.prev' | t }}</button>
          <button type="button" class="btn" [disabled]="isThisWeek()" (click)="shift(7)">{{ 'pay.next' | t }} ›</button>
        </div>
        @for (r of rows(); track r.worker.id) {
          <section class="card">
            <p class="sentence">{{ r.worker.name }} · {{ (r.worker.kind === 'hauler' ? 'workers.hauler' : 'workers.loader') | t }}@if (r.worker.removedAt) { <span class="badge">{{ 'people.removed_badge' | t }}</span>}</p>
            @if (r.worker.kind === 'loader') {
              <p>{{ 'pay.days_line' | t: { days: r.days.length, amount: pesos(r.earnedCents) } }}</p>
              <small class="hint">{{ dayList(r) }}</small>
              @if (r.noTimeOut.length) {
                <p class="warn">{{ 'pay.no_out' | t: { dates: datesText(r.noTimeOut) } }}</p>
              }
            } @else {
              <p>{{ 'pay.haul_line' | t: { kg: kg(r.hauledG), n: r.pickups, amount: pesos(r.earnedCents) } }}</p>
            }
            @if (r.paidCents) {
              <p>{{ 'pay.paid_line' | t: { amount: pesos(r.paidCents) } }}</p>
            }
            @if (r.dueCents > 0) {
              @if (r.advanceDeductCents) {
                <p>{{ 'pay.adv_line' | t: { amount: pesos(r.advanceDeductCents) } }}</p>
              }
              <p class="sentence">{{ 'pay.net_line' | t: { amount: pesos(r.netCents) } }}</p>
              <button type="button" class="btn primary big" (click)="startPay(r)">{{ 'pay.pay_btn' | t: { name: r.worker.name } }}</button>
            } @else {
              <p class="saved">{{ 'pay.all_paid' | t }}</p>
            }
          </section>
        } @empty {
          <p>{{ 'pay.none' | t }}</p>
        }
        @if (totalDue()) {
          <p class="sentence">{{ 'pay.total' | t: { amount: pesos(totalDue()) } }}</p>
        }
      } @else {
        <app-readback [sentence]="paySentence()" [lines]="payLines()" [warnings]="payWarnings()" [error]="error()" [busy]="busy()" (yes)="savePay()" (no)="paying.set(null)" />
      }
    </main>
  `,
})
export class PayPage {
  private books = inject(BooksService);
  private i18n = inject(I18n);
  readonly date = date;
  readonly kg = kg;
  readonly pesos = pesos;

  private readonly thisWeek = computed(() => payWeekOf(this.books.state(), manilaDate(new Date().toISOString())));
  readonly weekStart = signal<string | null>(null);
  readonly week = computed(() => {
    const start = this.weekStart() ?? this.thisWeek().start;
    return { start, end: addDays(start, 6) };
  });
  readonly isThisWeek = computed(() => this.week().start >= this.thisWeek().start);
  readonly paying = signal<PaySheetRow | null>(null);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly backFn = () => this.paying.set(null);

  readonly rows = computed(() => paySheet(this.books.state(), this.week().start, new Date().toISOString()));
  readonly totalDue = computed(() => this.rows().reduce((s, r) => s + r.netCents, 0));

  shift(days: number) {
    this.weekStart.set(addDays(this.week().start, days));
  }

  dayList(r: PaySheetRow): string {
    return r.days.map((d) => this.i18n.t('pay.l_day', { date: date(d.date), rate: pesos(d.rateCents) })).join(' · ');
  }

  datesText(dates: string[]): string {
    return dates.map((d) => date(d)).join(', ');
  }

  startPay(r: PaySheetRow) {
    this.error.set('');
    this.paying.set(r);
  }

  readonly paySentence = computed(() => {
    const r = this.paying();
    return r ? this.i18n.t('pay.readback', { name: r.worker.name, amount: pesos(r.netCents), from: date(this.week().start), to: date(this.week().end) }) : '';
  });

  readonly payLines = computed<ReadLine[]>(() => {
    const r = this.paying();
    if (!r) return [];
    return [
      {
        label: r.worker.kind === 'loader' ? this.i18n.t('workers.l_days', { days: r.days.length }) : this.i18n.t('workers.l_hauling'),
        value: pesos(r.earnedCents),
      },
      ...(r.paidCents ? [{ label: this.i18n.t('pay.l_paid'), value: `−${pesos(r.paidCents)}` }] : []),
      // Paid earlier outside the pay sheet: only what is still owed overall is paid now.
      ...(r.dueCents !== r.earnedCents - r.paidCents ? [{ label: this.i18n.t('pay.l_due'), value: pesos(r.dueCents) }] : []),
      ...(r.advanceDeductCents ? [{ label: this.i18n.t('buy.l_advance'), value: `−${pesos(r.advanceDeductCents)}` }] : []),
      { label: this.i18n.t('buy.l_cash'), value: pesos(r.netCents), strong: true },
    ];
  });

  readonly payWarnings = computed(() => {
    const r = this.paying();
    return r?.noTimeOut.length ? [this.i18n.t('pay.no_out', { dates: this.datesText(r.noTimeOut) })] : [];
  });

  async savePay() {
    const r = this.paying();
    if (!r) return;
    this.busy.set(true);
    const res = await this.books.submit('pay_week', { workerId: r.worker.id, weekStart: this.week().start, advanceDeductCents: r.advanceDeductCents });
    this.busy.set(false);
    if (!res.ok) return this.error.set(this.i18n.t(errorKey(res.error)));
    this.paying.set(null);
  }
}
