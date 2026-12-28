import { Component, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { HIGH_YEARLY_BP, interestDays, interestFor, manilaDate, yearlyRateBp, type InterestType } from '@copra/core';
import { BooksService } from '../core/books.service';
import { date, pesos } from '../core/format';
import { I18n, TPipe, type Lang } from '../core/i18n';
import { nameOf } from '../core/names';
import { SessionService } from '../core/session.service';
import { NumberInput, SignaturePad, TopBar, errorKey } from '../ui/ui';

/** "1.5%" from basis points. */
export function pctBp(bp: number): string {
  return `${(bp / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}%`;
}

/**
 * Signing an approved advance. First the owner says whether to add interest
 * (none, per month or per year); the app shows the interest in pesos, the
 * simple yearly rate and the total before anyone signs. Then the terms in plain
 * words, the borrower signs with a finger, then the owner. Saving records the
 * cash going out. The server keeps a fingerprint (SHA-256) of exactly what was signed.
 */
@Component({
  selector: 'app-sign',
  imports: [TPipe, TopBar, SignaturePad, RouterLink, NumberInput],
  template: `
    <app-top [title]="'sign.title' | t" [back]="!byManager() && (step() === 'sign' || step() === 'rate') ? backFn : null" />
    <main class="page">
      @if (!advance()) {
        <p>{{ 'err.not_found' | t }}</p>
      } @else if (advance()!.status === 'active') {
        <p class="saved">{{ 'sign.done' | t }}</p>
        <a class="btn big" [routerLink]="['/receipt', 'advance', advance()!.id]">{{ 'sign.print' | t }}</a>
        <a class="btn primary big" routerLink="/">{{ 'common.home' | t }}</a>
      } @else if (advance()!.status !== 'approved') {
        <p class="warn">{{ 'sign.not_approved' | t }}</p>
      } @else if (byManager()) {
        <section class="terms">
          <p>{{ terms() }}</p>
        </section>
        <app-signature [label]="'sign.borrower' | t: { name: borrower() }" (signed)="borrowerSig.set($event)" />
        @if (error()) {
          <p class="error">{{ error() }}</p>
        }
        <button type="button" class="btn yes big" [disabled]="!borrowerSig() || busy()" (click)="save()">
          {{ 'sign.save' | t: { amount: pesos(advance()!.amountCents) } }}
        </button>
      } @else {
        @switch (step()) {
          @case ('interest') {
            <p class="q-text">{{ 'sign.interest_q' | t }}</p>
            <button type="button" class="btn big" (click)="chooseType('none')">{{ 'sign.interest_none' | t }}</button>
            <button type="button" class="btn big" (click)="chooseType('month')">{{ 'sign.interest_month' | t }}</button>
            <button type="button" class="btn big" (click)="chooseType('year')">{{ 'sign.interest_year' | t }}</button>
          }
          @case ('rate') {
            <app-number [label]="(type() === 'month' ? 'sign.rate_q_month' : 'sign.rate_q_year') | t" unit="%" [hint]="rateHint()" [(value)]="ratePct" (enter)="rateOk() && step.set('sign')" />
            @if (rateBp() > 0) {
              <dl class="readback">
                <div class="line">
                  <dt>{{ 'sign.l_amount' | t }}</dt>
                  <dd>{{ pesos(advance()!.amountCents) }}</dd>
                </div>
                <div class="line">
                  <dt>{{ 'sign.l_interest' | t }}</dt>
                  <dd>{{ pesos(interestCents()) }}</dd>
                </div>
                <div class="line">
                  <dt>{{ 'sign.l_yearly' | t }}</dt>
                  <dd>{{ pctBp(yearlyBp()) }}</dd>
                </div>
                <div class="line strong">
                  <dt>{{ 'sign.l_total' | t }}</dt>
                  <dd>{{ pesos(totalCents()) }}</dd>
                </div>
              </dl>
            }
            @if (yearlyBp() > highBp) {
              <p class="warn">{{ 'sign.high_rate' | t }}</p>
            }
            @if (tooHigh()) {
              <p class="error">{{ 'err.bad_input' | t }}</p>
            }
            <button type="button" class="btn primary big" [disabled]="!rateOk()" (click)="step.set('sign')">{{ 'common.next' | t }}</button>
          }
          @case ('sign') {
            <section class="terms">
              <p>{{ terms() }}</p>
            </section>
            <app-signature [label]="'sign.borrower' | t: { name: borrower() }" (signed)="borrowerSig.set($event)" />
            <app-signature [label]="'sign.owner' | t: { name: session.me()?.name ?? '' }" (signed)="ownerSig.set($event)" />
            @if (error()) {
              <p class="error">{{ error() }}</p>
            }
            <button type="button" class="btn yes big" [disabled]="!borrowerSig() || !ownerSig() || busy()" (click)="save()">
              {{ 'sign.save' | t: { amount: pesos(advance()!.amountCents) } }}
            </button>
          }
        }
      }
    </main>
  `,
})
export class SignPage {
  readonly id = input.required<string>();
  private books = inject(BooksService);
  readonly session = inject(SessionService);
  private i18n = inject(I18n);
  readonly pesos = pesos;
  readonly pctBp = pctBp;
  readonly highBp = HIGH_YEARLY_BP;
  readonly step = signal<'interest' | 'rate' | 'sign'>('interest');
  readonly type = signal<InterestType>('none');
  readonly ratePct = signal<number | null>(null);
  readonly borrowerSig = signal<string | null>(null);
  readonly ownerSig = signal<string | null>(null);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly backFn = () => this.step.set(this.step() === 'sign' && this.type() !== 'none' ? 'rate' : 'interest');

  readonly advance = computed(() => this.books.state().advance.find((a) => a.id === this.id() && !a.voidedAt) ?? null);
  /** The manager hands the advance over: only the borrower signs, on the interest the owner set when approving. */
  readonly byManager = computed(() => this.session.me()?.role === 'manager');

  constructor() {
    // Start from the interest the owner set when approving; an owner can still change it here.
    effect(() => {
      const a = this.advance();
      if (!a || this.started) return;
      this.started = true;
      this.type.set(a.interestType);
      this.ratePct.set(a.interestType === 'none' ? null : a.interestRateBp / 100);
    });
  }
  private started = false;
  readonly borrower = computed(() => nameOf(this.books.state(), this.advance()?.partyId));

  readonly today = computed(() => manilaDate(new Date().toISOString()));
  readonly rateBp = computed(() => (this.type() === 'none' ? 0 : Math.round((this.ratePct() ?? 0) * 100)));
  readonly tooHigh = computed(() => (this.type() === 'month' && this.rateBp() > 1000) || (this.type() === 'year' && this.rateBp() > 12000));
  readonly rateOk = computed(() => this.rateBp() > 0 && !this.tooHigh());
  readonly yearlyBp = computed(() => yearlyRateBp(this.type(), this.rateBp()));
  readonly interestCents = computed(() => {
    const a = this.advance();
    if (!a) return 0;
    return interestFor(a.amountCents, { type: this.type(), rateBp: this.rateBp(), start: this.today(), due: a.dueDate });
  });
  readonly totalCents = computed(() => (this.advance()?.amountCents ?? 0) + this.interestCents());
  readonly rateHint = computed(() => {
    const a = this.advance();
    if (!a) return '';
    return this.i18n.t('sign.rate_hint', { amount: pesos(a.amountCents), due: date(a.dueDate), days: interestDays({ start: this.today(), due: a.dueDate }) });
  });

  chooseType(t: InterestType) {
    this.type.set(t);
    this.step.set(t === 'none' ? 'sign' : 'rate');
  }

  /** The agreement text, in the chosen language and in English, so both are on the signed copy. */
  readonly terms = computed(() => {
    const a = this.advance();
    if (!a) return '';
    const how = a.repayment === 'sales' ? 'sign.how_sales' : a.repayment === 'pay' ? 'sign.how_pay' : 'sign.how_cash';
    const withInterest = this.type() !== 'none' && this.rateBp() > 0;
    const approver = nameOf(this.books.state(), a.decidedBy);
    const base = {
      name: this.borrower(),
      amount: pesos(a.amountCents),
      date: date(new Date().toISOString()),
      due: date(a.dueDate),
      owner: this.byManager() ? approver : (this.session.me()?.name ?? ''),
    };
    const text = (lang: Lang) =>
      withInterest
        ? this.i18n.tIn(lang, 'sign.terms_interest', {
            ...base,
            how: this.i18n.tIn(lang, how),
            rate: pctBp(this.rateBp()),
            per: this.i18n.tIn(lang, this.type() === 'month' ? 'sign.per_month' : 'sign.per_year'),
            yearly: pctBp(this.yearlyBp()),
            start: date(this.today()),
            interest: pesos(this.interestCents()),
            total: pesos(this.totalCents()),
          })
        : this.i18n.tIn(lang, 'sign.terms', { ...base, how: this.i18n.tIn(lang, how) });
    const handed = (lang: Lang) =>
      this.byManager()
        ? ' ' + this.i18n.tIn(lang, 'sign.handed_by', { owner: approver, approved: a.decidedAt ? date(a.decidedAt) : '', manager: this.session.me()?.name ?? '' })
        : '';
    const lang = this.i18n.lang();
    return lang === 'en' ? text('en') + handed('en') : `${text(lang)}${handed(lang)}\n\n${text('en')}${handed('en')}`;
  });

  async save() {
    this.busy.set(true);
    const withInterest = this.type() !== 'none' && this.rateBp() > 0;
    const r = this.byManager()
      ? await this.books.submit('advance_sign', { advanceId: this.id(), termsText: this.terms(), borrowerSignature: this.borrowerSig() })
      : await this.books.submit('advance_sign', {
          advanceId: this.id(),
          termsText: this.terms(),
          borrowerSignature: this.borrowerSig(),
          ownerSignature: this.ownerSig(),
          ...(withInterest ? { interestType: this.type(), interestRateBp: this.rateBp(), interestStart: this.today() } : {}),
        });
    this.busy.set(false);
    if (!r.ok) this.error.set(this.i18n.t(errorKey(r.error)));
  }
}
