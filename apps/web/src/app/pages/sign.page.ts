import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BooksService } from '../core/books.service';
import { date, pesos } from '../core/format';
import { I18n, TPipe, type Lang } from '../core/i18n';
import { nameOf } from '../core/names';
import { SessionService } from '../core/session.service';
import { SignaturePad, TopBar, errorKey } from '../ui/ui';

/**
 * Signing an approved advance: the terms in plain words, the borrower signs
 * with a finger, then the owner. Saving records the cash going out.
 * The server keeps a fingerprint (SHA-256) of exactly what was signed.
 */
@Component({
  selector: 'app-sign',
  imports: [TPipe, TopBar, SignaturePad, RouterLink],
  template: `
    <app-top [title]="'sign.title' | t" />
    <main class="page">
      @if (!advance()) {
        <p>{{ 'err.not_found' | t }}</p>
      } @else if (advance()!.status === 'active') {
        <p class="saved">{{ 'sign.done' | t }}</p>
        <a class="btn big" [routerLink]="['/receipt', 'advance', advance()!.id]">{{ 'sign.print' | t }}</a>
        <a class="btn primary big" routerLink="/">{{ 'common.home' | t }}</a>
      } @else if (advance()!.status !== 'approved') {
        <p class="warn">{{ 'sign.not_approved' | t }}</p>
      } @else {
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
    </main>
  `,
})
export class SignPage {
  readonly id = input.required<string>();
  private books = inject(BooksService);
  readonly session = inject(SessionService);
  private i18n = inject(I18n);
  readonly pesos = pesos;
  readonly borrowerSig = signal<string | null>(null);
  readonly ownerSig = signal<string | null>(null);
  readonly error = signal('');
  readonly busy = signal(false);

  readonly advance = computed(() => this.books.state().advance.find((a) => a.id === this.id() && !a.voidedAt) ?? null);
  readonly borrower = computed(() => nameOf(this.books.state(), this.advance()?.partyId));

  /** The agreement text, in the chosen language and in English, so both are on the signed copy. */
  readonly terms = computed(() => {
    const a = this.advance();
    if (!a) return '';
    const how = a.repayment === 'sales' ? 'sign.how_sales' : a.repayment === 'pay' ? 'sign.how_pay' : 'sign.how_cash';
    const text = (lang: Lang) =>
      this.i18n.tIn(lang, 'sign.terms', {
        name: this.borrower(),
        amount: pesos(a.amountCents),
        date: date(new Date().toISOString()),
        due: date(a.dueDate),
        owner: this.session.me()?.name ?? '',
        how: this.i18n.tIn(lang, how),
      });
    const lang = this.i18n.lang();
    return lang === 'en' ? text('en') : `${text(lang)}\n\n${text('en')}`;
  });

  async save() {
    this.busy.set(true);
    const r = await this.books.submit('advance_sign', {
      advanceId: this.id(),
      termsText: this.terms(),
      borrowerSignature: this.borrowerSig(),
      ownerSignature: this.ownerSig(),
    });
    this.busy.set(false);
    if (!r.ok) this.error.set(this.i18n.t(errorKey(r.error)));
  }
}
