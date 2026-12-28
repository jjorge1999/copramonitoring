import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { holderBalance } from '@copra/core';
import { BooksService } from '../core/books.service';
import { pesos } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { SessionService } from '../core/session.service';
import { NumberInput, ReadBack, TopBar, errorKey } from '../ui/ui';

/**
 * Day-end cash count: type the one number you count. The app compares it with
 * what the entries say you should hold and shows the owners any difference.
 */
@Component({
  selector: 'app-count',
  imports: [TPipe, TopBar, NumberInput, ReadBack, RouterLink],
  template: `
    <app-top [title]="'more.count' | t" />
    <main class="page">
      @switch (step()) {
        @case ('enter') {
          <app-number [label]="'count.how_much' | t" unit="₱" [(value)]="amount" (enter)="amount() != null && step.set('check')" />
          <button type="button" class="btn primary big" [disabled]="amount() == null" (click)="step.set('check')">{{ 'common.next' | t }}</button>
        }
        @case ('check') {
          <app-readback
            [sentence]="'count.readback' | t: { amount: pesos(cents()) }"
            [lines]="[
              { label: ('count.should' | t), value: pesos(expected()) },
              { label: ('count.diff' | t), value: pesos(cents() - expected()), strong: true },
            ]"
            [error]="error()"
            (yes)="save()"
            (no)="step.set('enter')"
          />
        }
        @case ('done') {
          <p class="saved">{{ (cents() === expected() ? 'count.match' : 'count.off') | t: { diff: pesos(cents() - expected()) } }}</p>
          <a class="btn primary big" routerLink="/">{{ 'common.home' | t }}</a>
        }
      }
    </main>
  `,
})
export class CountPage {
  private books = inject(BooksService);
  private session = inject(SessionService);
  private i18n = inject(I18n);
  readonly pesos = pesos;
  readonly step = signal<'enter' | 'check' | 'done'>('enter');
  readonly amount = signal<number | null>(null);
  readonly error = signal('');
  readonly cents = computed(() => Math.round((this.amount() ?? 0) * 100));
  readonly expected = computed(() => holderBalance(this.books.state().money_entry, this.session.me()?.id ?? ''));

  async save() {
    const r = await this.books.submit('cash_count', { countedCents: this.cents() });
    if (!r.ok) this.error.set(this.i18n.t(errorKey(r.error)));
    else this.step.set('done');
  }
}
