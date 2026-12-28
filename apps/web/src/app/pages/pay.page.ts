import { Component, computed, inject, signal } from '@angular/core';
import { addDays, live, manilaDate, paySheet, payWeekOf, suggestedExtra, type PayAdjustment, type PaySheetRow, type WorkDay } from '@copra/core';
import { nameOf } from '../core/names';
import { BooksService } from '../core/books.service';
import { date, kg, pesos } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { NumberInput, ReadBack, TopBar, errorKey, type ReadLine } from '../ui/ui';
import { SessionService } from '../core/session.service';
import { rateText } from '../core/pay-text';

/**
 * The weekly pay sheet. Loaders: each day they timed in on the site tablet,
 * paid by the scheme they accepted (per day, with half days, per truck or per
 * kilo loaded), plus any approved extra pay for a day. Haulers: the week's pickups at their rate
 * per kilo. Advances repaid from pay are taken off. Paying one person is one
 * tap and a plain read-back; the cash out and the advance repayment are
 * recorded with it. A week can be paid in parts: what was paid is not paid again.
 */
@Component({
  selector: 'app-pay',
  imports: [TPipe, TopBar, ReadBack, NumberInput],
  template: `
    <app-top [title]="'more.pay' | t" [back]="paying() || extraFor() || dropping() ? backFn : null" />
    <main class="page wide">
      @if (dropping(); as a) {
        <!-- Owners delete an extra pay for good, with a reason kept in the deletion log. -->
        <label class="q">
          <span class="q-text">{{ 'del.why' | t }}</span>
          <input class="search" [value]="dropWhy()" (input)="dropWhy.set($any($event.target).value)" maxlength="200" />
        </label>
        <app-readback
          [sentence]="'del.extra_sentence' | t: { name: nameOf(a.workerId), amount: pesos(a.amountCents), date: date(a.date) }"
          [lines]="[{ label: ('pay.extra_l_reason' | t), value: a.reason }]"
          [warnings]="[('del.no_undo' | t)]"
          [yesLabel]="'del.yes' | t"
          [error]="dropWhy().trim() ? error() : ('del.need_why' | t)"
          [busy]="busy()"
          [blocked]="!dropWhy().trim()"
          (yes)="dropExtra()"
          (no)="dropping.set(null)"
        />
      } @else if (extraFor(); as x) {
        @switch (extraStep()) {
          @case ('day') {
            <p class="q-text">{{ 'pay.extra_day_q' | t }}</p>
            @for (d of x.days; track d.date) {
              <button type="button" class="pick" (click)="pickExtraDay(d)">
                <span>{{ 'pay.extra_day' | t: { date: date(d.date), pay: pesos(d.payCents) } }}</span>
                @if (d.payType) {<small>{{ rateLine(d) }}</small>}
              </button>
            }
          }
          @case ('load') {
            <p class="q-text">{{ 'pay.extra_load_q' | t }}</p>
            <app-number [label]="'pay.extra_est' | t" unit="kg" [(value)]="estKg" />
            <app-number [label]="'pay.extra_act' | t" unit="kg" [(value)]="actKg" (enter)="loadNext()" />
            @if (suggestion()) {
              <p class="hint">{{ 'pay.extra_suggest' | t: { amount: pesos(suggestion()) } }}</p>
            }
            <button type="button" class="btn primary big" [disabled]="!estKg() || !actKg()" (click)="loadNext()">{{ 'common.next' | t }}</button>
            <button type="button" class="btn big" (click)="estKg.set(null); actKg.set(null); extraStep.set('amount')">{{ 'pay.extra_skip' | t }}</button>
          }
          @case ('amount') {
            <app-number [label]="'pay.extra_amount' | t" unit="₱" [(value)]="extraPesos" (enter)="extraPesos() && extraStep.set('reason')" />
            @if (suggestion()) {
              <p class="hint">{{ 'pay.extra_suggest' | t: { amount: pesos(suggestion()) } }}</p>
            }
            <button type="button" class="btn primary big" [disabled]="!extraPesos()" (click)="extraStep.set('reason')">{{ 'common.next' | t }}</button>
          }
          @case ('reason') {
            <label class="q">
              <span class="q-text">{{ 'pay.extra_reason' | t }}</span>
              <input class="search" [value]="reason()" (input)="reason.set($any($event.target).value)" maxlength="200" />
            </label>
            <button type="button" class="btn primary big" [disabled]="reason().trim().length < 3" (click)="extraStep.set('check')">{{ 'common.next' | t }}</button>
          }
          @case ('check') {
            <app-readback [sentence]="extraSentence()" [lines]="extraLines()" [warnings]="session.isOwner() ? [] : [('pay.extra_needs_owner' | t)]" [error]="error()" [busy]="busy()" (yes)="saveExtra()" (no)="extraFor.set(null)" />
          }
        }
      } @else if (!paying()) {
        <!-- The week and its arrows on one row; the total to pay right under it. -->
        <div class="week-nav">
          <button type="button" class="btn small" [attr.aria-label]="'pay.prev' | t" (click)="shift(-7)">‹</button>
          <p class="sentence center">{{ 'pay.week' | t: { from: date(week().start), to: date(week().end) } }}</p>
          <button type="button" class="btn small" [attr.aria-label]="'pay.next' | t" [disabled]="isThisWeek()" (click)="shift(7)">›</button>
        </div>
        @if (totalDue()) {
          <p class="sentence">{{ 'pay.total' | t: { amount: pesos(totalDue()) } }}</p>
        }
        @for (r of rows(); track r.worker.id) {
          <section class="card">
            <p class="sentence">{{ r.worker.name }} · {{ (r.worker.kind === 'hauler' ? 'workers.hauler' : 'workers.loader') | t }}@if (r.worker.removedAt) { <span class="badge">{{ 'people.removed_badge' | t }}</span>}</p>
            @if (r.worker.kind === 'loader') {
              <p>{{ 'pay.days_line' | t: { days: r.days.length, amount: pesos(r.earnedCents) } }}</p>
              <small class="hint">{{ dayList(r) }}</small>
              @if (r.noTimeOut.length) {
                <p class="warn">{{ 'pay.no_out' | t: { dates: datesText(r.noTimeOut) } }}</p>
              }
              @for (pe of pendingExtras(r.worker.id); track pe.id) {
                <p class="warn">{{ 'pay.extra_pending' | t: { amount: pesos(pe.amountCents), date: date(pe.date) } }}</p>
              }
              @if (session.isOwner()) {
                @for (ex of weekExtras(r.worker.id); track ex.id) {
                  <div class="pair">
                    <small class="hint">{{ 'pay.extra_row' | t: { amount: pesos(ex.amountCents), date: date(ex.date) } }}</small>
                    <button type="button" class="btn small" (click)="startDrop(ex)">{{ 'del.extra_btn' | t }}</button>
                  </div>
                }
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
            @if (r.worker.kind === 'loader' && r.days.length && canExtra()) {
              <div class="card-actions">
                <button type="button" class="btn small" (click)="startExtra(r)">{{ 'pay.extra_btn' | t: { name: r.worker.name } }}</button>
              </div>
            }
          </section>
        } @empty {
          <p>{{ 'pay.none' | t }}</p>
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
  readonly backFn = () => {
    this.paying.set(null);
    this.extraFor.set(null);
    this.dropping.set(null);
  };

  // ---- owners delete an extra pay ----
  readonly dropping = signal<PayAdjustment | null>(null);
  readonly dropWhy = signal('');

  weekExtras(workerId: string) {
    const w = this.week();
    return live(this.books.state().pay_adjustment).filter((a) => a.workerId === workerId && a.status !== 'declined' && a.date >= w.start && a.date <= w.end);
  }

  nameOf(id: string) {
    return nameOf(this.books.state(), id);
  }

  startDrop(a: PayAdjustment) {
    this.error.set('');
    this.dropWhy.set('');
    this.dropping.set(a);
  }

  async dropExtra() {
    const a = this.dropping();
    const why = this.dropWhy().trim();
    if (!a || !why || this.busy()) return;
    this.busy.set(true);
    const res = await this.books.submit('erase', { target: 'pay_adjustment', targetId: a.id, reason: why });
    this.busy.set(false);
    if (!res.ok) return this.error.set(this.i18n.t(errorKey(res.error)));
    this.dropping.set(null);
  }
  readonly session = inject(SessionService);
  readonly canExtra = computed(() => this.session.isOwner() || this.session.me()?.role === 'manager');

  // ---- same-day extra pay: day, load (optional), amount, reason, read-back ----
  readonly extraFor = signal<PaySheetRow | null>(null);
  readonly extraStep = signal<'day' | 'load' | 'amount' | 'reason' | 'check'>('day');
  readonly extraDay = signal<WorkDay | null>(null);
  readonly estKg = signal<number | null>(null);
  readonly actKg = signal<number | null>(null);
  readonly extraPesos = signal<number | null>(null);
  readonly reason = signal('');
  /** rate × actual ÷ estimate − rate, on the day's pay by the loader's scheme. */
  readonly suggestion = computed(() => {
    const d = this.extraDay();
    return d && this.estKg() && this.actKg() ? suggestedExtra(d.basePayCents, this.estKg()!, this.actKg()!) : 0;
  });

  pendingExtras(workerId: string) {
    const w = this.week();
    return live(this.books.state().pay_adjustment).filter((a) => a.workerId === workerId && a.status === 'pending' && a.date >= w.start && a.date <= w.end);
  }

  rateLine(d: WorkDay): string {
    return d.payType ? rateText(this.i18n, { payType: d.payType, rateCents: d.rateCents }) : '';
  }

  startExtra(r: PaySheetRow) {
    this.error.set('');
    this.extraDay.set(null);
    this.estKg.set(null);
    this.actKg.set(null);
    this.extraPesos.set(null);
    this.reason.set('');
    this.extraStep.set(r.days.length === 1 ? 'load' : 'day');
    if (r.days.length === 1) this.extraDay.set(r.days[0]!);
    this.extraFor.set(r);
  }

  pickExtraDay(d: WorkDay) {
    this.extraDay.set(d);
    this.extraStep.set('load');
  }

  loadNext() {
    if (!this.estKg() || !this.actKg()) return;
    if (this.suggestion()) this.extraPesos.set(this.suggestion() / 100);
    this.extraStep.set('amount');
  }

  readonly extraCents = computed(() => Math.round((this.extraPesos() ?? 0) * 100));

  readonly extraSentence = computed(() => {
    const r = this.extraFor();
    const d = this.extraDay();
    return r && d ? this.i18n.t('pay.extra_readback', { amount: pesos(this.extraCents()), name: r.worker.name, date: date(d.date) }) : '';
  });

  readonly extraLines = computed<ReadLine[]>(() => {
    const lines: ReadLine[] = [{ label: this.i18n.t('pay.extra_l_reason'), value: this.reason().trim() }];
    if (this.estKg() && this.actKg()) lines.push({ label: this.i18n.t('pay.extra_l_load'), value: `${kg(this.estKg()! * 1000)} → ${kg(this.actKg()! * 1000)}` });
    return lines;
  });

  async saveExtra() {
    const r = this.extraFor();
    const d = this.extraDay();
    if (!r || !d || this.busy()) return;
    this.busy.set(true);
    const res = await this.books.submit('pay_adjust', {
      workerId: r.worker.id,
      date: d.date,
      amountCents: this.extraCents(),
      reason: this.reason().trim(),
      ...(this.estKg() && this.actKg() ? { estimateKg: Math.round(this.estKg()!), actualKg: Math.round(this.actKg()!) } : {}),
    });
    this.busy.set(false);
    if (!res.ok) return this.error.set(this.i18n.t(errorKey(res.error)));
    this.extraFor.set(null);
  }

  readonly rows = computed(() => paySheet(this.books.state(), this.week().start, new Date().toISOString()));
  readonly totalDue = computed(() => this.rows().reduce((s, r) => s + r.netCents, 0));

  shift(days: number) {
    this.weekStart.set(addDays(this.week().start, days));
  }

  dayList(r: PaySheetRow): string {
    return r.days
      .map((d) =>
        d.extraCents
          ? this.i18n.t('pay.l_day_extra', { date: date(d.date), rate: pesos(d.basePayCents), extra: pesos(d.extraCents) })
          : this.i18n.t('pay.l_day', { date: date(d.date), rate: pesos(d.payCents) }),
      )
      .join(' · ');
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
