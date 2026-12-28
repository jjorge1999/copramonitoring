import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BooksService } from '../core/books.service';
import { pesos } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { NumberInput, ReadBack, TopBar, errorKey } from '../ui/ui';

/** An owner puts money into the business. */
@Component({
  selector: 'app-capital',
  imports: [TPipe, TopBar, NumberInput, ReadBack, RouterLink],
  template: `
    <app-top [title]="'more.capital' | t" />
    <main class="page">
      @switch (step()) {
        @case ('enter') {
          <app-number [label]="'capital.how_much' | t" unit="₱" [(value)]="amount" (enter)="amount() && step.set('check')" />
          <button type="button" class="btn primary big" [disabled]="!amount()" (click)="step.set('check')">{{ 'common.next' | t }}</button>
        }
        @case ('check') {
          <app-readback [sentence]="'capital.readback' | t: { amount: pesos(cents()) }" [error]="error()" (yes)="save()" (no)="step.set('enter')" />
        }
        @case ('done') {
          <p class="saved">{{ 'common.saved' | t }} {{ 'capital.readback' | t: { amount: pesos(cents()) } }}</p>
          <a class="btn primary big" routerLink="/">{{ 'common.home' | t }}</a>
        }
      }
    </main>
  `,
})
export class CapitalPage {
  private books = inject(BooksService);
  private i18n = inject(I18n);
  readonly pesos = pesos;
  readonly step = signal<'enter' | 'check' | 'done'>('enter');
  readonly amount = signal<number | null>(null);
  readonly error = signal('');
  readonly cents = computed(() => Math.round((this.amount() ?? 0) * 100));

  async save() {
    const r = await this.books.submit('cash_in', { category: 'capital_in', amountCents: this.cents() });
    if (!r.ok) this.error.set(this.i18n.t(errorKey(r.error)));
    else this.step.set('done');
  }
}
