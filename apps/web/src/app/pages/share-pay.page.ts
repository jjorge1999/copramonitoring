import { Component, computed, inject, input, signal, type OnInit } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { holderBalance, shareholderOwed } from '@copra/core';
import { BooksService } from '../core/books.service';
import { pesos } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { nameOf } from '../core/names';
import { SessionService } from '../core/session.service';
import { NumberInput, ReadBack, TopBar, errorKey } from '../ui/ui';

/**
 * An owner gives a shareholder their share. The amount starts at all that is
 * owed; the money comes out of the owner's own cash and shows in the cash book.
 */
@Component({
  selector: 'app-share-pay',
  imports: [TPipe, TopBar, NumberInput, ReadBack, RouterLink],
  template: `
    <app-top [title]="'sh.pay_title' | t" [back]="backFn" />
    <main class="page">
      @switch (step()) {
        @case ('amount') {
          @if (owed() <= 0) {
            <p class="hint">{{ 'sh.pay_nothing' | t: { name: name() } }}</p>
            <a class="btn big" routerLink="/shareholders">{{ 'sh.title' | t }}</a>
          } @else {
            <p class="hint">{{ 'sh.pay_owed' | t: { name: name(), amount: pesos(owed()) } }}</p>
            <app-number [label]="'sh.pay_how_much' | t: { name: name() }" unit="₱" [(value)]="amount" (enter)="next()" />
            @if (tooMuch()) {
              <p class="error">{{ 'sh.pay_too_much' | t: { amount: pesos(owed()) } }}</p>
            }
            <button type="button" class="btn primary big" [disabled]="!ok()" (click)="next()">{{ 'common.next' | t }}</button>
          }
        }
        @case ('check') {
          <app-readback [sentence]="sentence()" [lines]="lines()" [error]="error()" [busy]="busy()" (yes)="save()" (no)="step.set('amount')" />
        }
        @case ('done') {
          <p class="saved">{{ 'common.saved' | t }} {{ sentence() }}</p>
          <a class="btn primary big" routerLink="/shareholders">{{ 'sh.title' | t }}</a>
          <a class="btn big" routerLink="/">{{ 'common.home' | t }}</a>
        }
      }
    </main>
  `,
})
export class SharePayPage implements OnInit {
  readonly id = input.required<string>();
  private router = inject(Router);
  private books = inject(BooksService);
  private session = inject(SessionService);
  private i18n = inject(I18n);
  readonly pesos = pesos;
  readonly step = signal<'amount' | 'check' | 'done'>('amount');
  readonly error = signal('');
  readonly busy = signal(false);

  readonly backFn = () => {
    if (this.step() === 'check') this.step.set('amount');
    else void this.router.navigate(['/shareholders']);
  };

  readonly owed = computed(() => shareholderOwed(this.books.state(), this.id()));
  readonly name = computed(() => nameOf(this.books.state(), this.id()));
  readonly amount = signal<number | null>(null);
  readonly cents = computed(() => Math.round((this.amount() ?? 0) * 100));
  readonly tooMuch = computed(() => this.cents() > this.owed());
  readonly ok = computed(() => this.cents() > 0 && !this.tooMuch());
  private readonly myCash = computed(() => holderBalance(this.books.state().money_entry, this.session.me()?.id ?? ''));
  private readonly savedLeft = signal(0);

  ngOnInit() {
    const o = this.owed();
    if (o > 0) this.amount.set(o / 100);
  }

  readonly sentence = computed(() => this.i18n.t('sh.pay_readback', { name: this.name(), amount: pesos(this.cents()) }));
  readonly lines = computed(() => {
    const done = this.step() === 'done';
    const left = done ? this.savedLeft() : this.owed() - this.cents();
    return [
      { label: this.i18n.t('sh.pay_left'), value: left > 0 ? pesos(left) : this.i18n.t('pb.all_paid'), strong: true },
      { label: this.i18n.t('cash.you_will_hold'), value: pesos(done ? this.myCash() : this.myCash() - this.cents()) },
      { label: this.i18n.t('common.entered_by'), value: this.session.me()?.name ?? '' },
    ];
  });

  next() {
    if (this.ok()) {
      this.error.set('');
      this.step.set('check');
    }
  }

  async save() {
    this.busy.set(true);
    this.savedLeft.set(this.owed() - this.cents());
    const r = await this.books.submit('share_payout', { shareholderId: this.id(), amountCents: this.cents() });
    this.busy.set(false);
    if (!r.ok) this.error.set(this.i18n.t(errorKey(r.error)));
    else this.step.set('done');
  }
}
