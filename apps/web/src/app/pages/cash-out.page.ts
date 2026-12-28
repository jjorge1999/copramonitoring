import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { CASH_OUT_CATEGORIES, holderBalance, type CashOutCategory } from '@copra/core';
import { BooksService } from '../core/books.service';
import type { Key } from '../core/dict';
import { pesos } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { nameOf } from '../core/names';
import { SessionService } from '../core/session.service';
import { NumberInput, PickList, ReadBack, TopBar, errorKey } from '../ui/ui';

/** Cash out: what for, how much. Handing cash to someone else in the business is a cash out too. */
@Component({
  selector: 'app-cash-out',
  imports: [TPipe, TopBar, PickList, NumberInput, ReadBack, RouterLink],
  template: `
    <app-top [title]="'cash.title' | t" [back]="step() === 'what' || step() === 'done' ? null : backFn" />
    <main class="page">
      @switch (step()) {
        @case ('what') {
          <p class="hint">{{ 'cash.you_hold' | t: { amount: pesos(myCash()) } }}</p>
          <p class="q-text">{{ 'cash.what_for' | t }}</p>
          @for (c of categories(); track c) {
            <button type="button" class="btn big" (click)="pick(c)">{{ catKey(c) | t }}</button>
          }
        }
        @case ('who') {
          <app-pick [label]="'cash.to_whom' | t" [items]="people()" [selected]="toHolder()" (picked)="toHolder.set($event); step.set('amount')" />
        }
        @case ('amount') {
          <app-number [label]="'cash.how_much' | t" unit="₱" [(value)]="amount" (enter)="toNote()" />
          <button type="button" class="btn primary big" [disabled]="!amount()" (click)="toNote()">{{ 'common.next' | t }}</button>
        }
        @case ('note') {
          <label class="q">
            <span class="q-text">{{ 'cash.note' | t }}</span>
            <input class="search" [value]="note()" (input)="note.set($any($event.target).value)" />
          </label>
          <button type="button" class="btn primary big" (click)="step.set('check')">{{ note().trim() ? ('common.next' | t) : ('common.skip' | t) }}</button>
        }
        @case ('check') {
          <app-readback [sentence]="sentence()" [lines]="lines()" [error]="error()" [busy]="busy()" (yes)="save()" (no)="step.set('what')" />
        }
        @case ('done') {
          <p class="saved">{{ 'common.saved' | t }} {{ sentence() }}</p>
          <a class="btn primary big" routerLink="/">{{ 'common.home' | t }}</a>
        }
      }
    </main>
  `,
})
export class CashOutPage {
  private books = inject(BooksService);
  private session = inject(SessionService);
  private i18n = inject(I18n);
  readonly pesos = pesos;
  readonly step = signal<'what' | 'who' | 'amount' | 'note' | 'check' | 'done'>('what');
  readonly category = signal<CashOutCategory | null>(null);
  readonly toHolder = signal<string | null>(null);
  readonly amount = signal<number | null>(null);
  readonly note = signal('');
  readonly error = signal('');
  readonly busy = signal(false);

  readonly backFn = () => {
    const s = this.step();
    if (s === 'who' || (s === 'amount' && this.category() !== 'give_cash')) this.step.set('what');
    else if (s === 'amount') this.step.set('who');
    else if (s === 'note') this.step.set('amount');
    else if (s === 'check') this.step.set('note');
  };

  readonly categories = computed(() => CASH_OUT_CATEGORIES.filter((c) => c !== 'owner_withdrawal' || this.session.isOwner()));
  readonly myCash = computed(() => holderBalance(this.books.state().money_entry, this.session.me()?.id ?? ''));
  readonly people = computed(() =>
    this.books
      .state()
      .app_user.filter((u) => !u.disabledAt && u.id !== this.session.me()?.id)
      .map((u) => ({ id: u.id, label: u.name, sub: this.i18n.t(u.role === 'owner' ? 'role.owner' : 'role.manager') })),
  );

  catKey(c: string): Key {
    return `cat.${c}` as Key;
  }

  pick(c: CashOutCategory) {
    this.category.set(c);
    this.step.set(c === 'give_cash' ? 'who' : 'amount');
  }

  toNote() {
    if (this.amount()) this.step.set('note');
  }

  readonly cents = computed(() => Math.round((this.amount() ?? 0) * 100));
  readonly sentence = computed(() => {
    const c = this.category();
    if (c === 'give_cash') return this.i18n.t('cash.readback_give', { amount: pesos(this.cents()), name: nameOf(this.books.state(), this.toHolder()) });
    return this.i18n.t('cash.readback', { amount: pesos(this.cents()), what: c ? this.i18n.t(this.catKey(c)) : '' });
  });
  readonly lines = computed(() => [
    { label: this.i18n.t('cash.you_will_hold'), value: pesos(this.myCash() - this.cents()), strong: true },
    ...(this.note().trim() ? [{ label: this.i18n.t('cash.note'), value: this.note().trim() }] : []),
    { label: this.i18n.t('common.entered_by'), value: this.session.me()?.name ?? '' },
  ]);

  async save() {
    this.busy.set(true);
    const r = await this.books.submit('cash_out', {
      category: this.category(),
      amountCents: this.cents(),
      ...(this.toHolder() && this.category() === 'give_cash' ? { toHolder: this.toHolder() } : {}),
      ...(this.note().trim() ? { note: this.note().trim() } : {}),
    });
    this.busy.set(false);
    if (!r.ok) this.error.set(this.i18n.t(errorKey(r.error)));
    else this.step.set('done');
  }
}
