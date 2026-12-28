import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { buyPriceAt, buyPriceHistory } from '@copra/core';
import { BooksService } from '../core/books.service';
import { dateTime, perKg } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { nameOf } from '../core/names';
import { SessionService } from '../core/session.service';
import { NumberInput, ReadBack, TopBar, errorKey } from '../ui/ui';

/** Buying price per kilo (at 6% moisture). Owners set it; the manager asks the owners. */
@Component({
  selector: 'app-price',
  imports: [TPipe, TopBar, NumberInput, ReadBack, RouterLink],
  template: `
    <app-top [title]="'more.price' | t" />
    <main class="page">
      @switch (step()) {
        @case ('enter') {
          <p class="hint">{{ 'price.now' | t: { price: current() } }}</p>
          <p class="hint">{{ 'price.per_farmer' | t }}</p>
          <a class="btn" routerLink="/list/prices">{{ 'list.prices' | t }}</a>
          <app-number [label]="'price.new' | t" unit="₱/kg" [(value)]="price" (enter)="price() && step.set('check')" />
          <button type="button" class="btn primary big" [disabled]="!price()" (click)="step.set('check')">{{ 'common.next' | t }}</button>
          <h2>{{ 'price.history' | t }}</h2>
          <ul class="rows">
            @for (p of history(); track p.id) {
              <li>
                <span>{{ perKg(p.centsPerKg) }}</span>
                <small>{{ dateTime(p.effectiveAt) }} · {{ who(p.changedBy) }}</small>
              </li>
            }
          </ul>
        }
        @case ('check') {
          <app-readback
            [sentence]="(session.isOwner() ? 'price.readback' : 'price.readback_ask') | t: { price: perKg(cents()) }"
            [error]="error()"
            [yesLabel]="session.isOwner() ? '' : ('adv.yes_send' | t)"
            (yes)="save()"
            (no)="step.set('enter')"
          />
        }
        @case ('done') {
          <p class="saved">{{ (session.isOwner() ? 'price.saved' : 'price.sent') | t: { price: perKg(cents()) } }}</p>
          <a class="btn primary big" routerLink="/">{{ 'common.home' | t }}</a>
        }
      }
    </main>
  `,
})
export class PricePage {
  private books = inject(BooksService);
  readonly session = inject(SessionService);
  private i18n = inject(I18n);
  readonly perKg = perKg;
  readonly dateTime = dateTime;
  readonly step = signal<'enter' | 'check' | 'done'>('enter');
  readonly price = signal<number | null>(null);
  readonly error = signal('');
  readonly cents = computed(() => Math.round((this.price() ?? 0) * 100));
  readonly current = computed(() => {
    const p = buyPriceAt(this.books.state(), new Date().toISOString());
    return p ? perKg(p.centsPerKg) : '—';
  });
  readonly history = computed(() => buyPriceHistory(this.books.state()).slice(0, 20));

  who(id: string) {
    return nameOf(this.books.state(), id);
  }

  async save() {
    const r = await this.books.submit('set_buy_price', { centsPerKg: this.cents() });
    if (!r.ok) this.error.set(this.i18n.t(errorKey(r.error)));
    else this.step.set('done');
  }
}
