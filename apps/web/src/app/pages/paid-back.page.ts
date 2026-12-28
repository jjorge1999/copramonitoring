import { Component, computed, inject, input, signal, type OnInit } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { advanceBalances, holderBalance } from '@copra/core';
import { BooksService } from '../core/books.service';
import { pesos } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { nameOf } from '../core/names';
import { SessionService } from '../core/session.service';
import { NumberInput, ReadBack, TopBar, errorKey } from '../ui/ui';

/**
 * Someone pays back an advance in cash. The amount starts at what is still
 * owed, so a full payback is one tap; the cash counts as held by whoever
 * takes it (the person using this phone).
 */
@Component({
  selector: 'app-paid-back',
  imports: [TPipe, TopBar, NumberInput, ReadBack, RouterLink],
  template: `
    <app-top [title]="'pb.title' | t" [back]="step() === 'check' || from() ? backFn : null" />
    <main class="page">
      @if (!bal() && step() !== 'done') {
        <p class="hint">{{ 'pb.nothing' | t }}</p>
        <a class="btn big" routerLink="/list/advances">{{ 'list.advances' | t }}</a>
      } @else {
        @switch (step()) {
          @case ('amount') {
            <p class="hint">{{ 'pb.owes' | t: { name: name(), amount: pesos(owed()) } }}</p>
            <app-number [label]="'pb.how_much' | t: { name: name() }" unit="₱" [(value)]="amount" (enter)="next()" />
            @if (tooMuch()) {
              <p class="error">{{ 'pb.too_much' | t: { amount: pesos(owed()) } }}</p>
            }
            <button type="button" class="btn primary big" [disabled]="!ok()" (click)="next()">{{ 'common.next' | t }}</button>
          }
          @case ('check') {
            <app-readback [sentence]="sentence()" [lines]="lines()" [error]="error()" [busy]="busy()" (yes)="save()" (no)="step.set('amount')" />
          }
          @case ('done') {
            <p class="saved">{{ 'common.saved' | t }} {{ sentence() }}</p>
            @if (from()) {
              <a class="btn primary big" [routerLink]="['/farmer', from()]">{{ 'farm.statement' | t: { name: name() } }}</a>
            } @else {
              <a class="btn primary big" routerLink="/list/advances">{{ 'list.advances' | t }}</a>
            }
            <a class="btn big" routerLink="/">{{ 'common.home' | t }}</a>
          }
        }
      }
    </main>
  `,
})
export class PaidBackPage implements OnInit {
  readonly id = input.required<string>();
  /** The farmer whose statement this was opened from, so Back goes there. */
  readonly from = input<string | undefined>();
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
    else void this.router.navigate(['/farmer', this.from()]);
  };

  /** The advance and what is left on it, while something is still owed. */
  readonly bal = computed(() => {
    const b = advanceBalances(this.books.state(), new Date().toISOString()).find((x) => x.advance.id === this.id());
    return b && b.balanceCents > 0 ? b : null;
  });
  readonly owed = computed(() => this.bal()?.balanceCents ?? 0);
  readonly name = computed(() => nameOf(this.books.state(), this.bal()?.advance.partyId ?? this.savedParty()));

  /** Starts at the whole amount still owed, in pesos. */
  readonly amount = signal<number | null>(null);
  readonly cents = computed(() => Math.round((this.amount() ?? 0) * 100));
  readonly tooMuch = computed(() => this.cents() > this.owed());
  readonly ok = computed(() => this.cents() > 0 && !this.tooMuch());

  private readonly myCash = computed(() => holderBalance(this.books.state().money_entry, this.session.me()?.id ?? ''));
  private readonly savedParty = signal<string | null>(null);
  private readonly savedLeft = signal(0);

  ngOnInit() {
    // Start at the whole amount still owed; the number box picks it up when it first shows.
    const o = this.owed();
    if (o > 0) this.amount.set(o / 100);
  }

  readonly sentence = computed(() => this.i18n.t('pb.readback', { name: this.name(), amount: pesos(this.cents()) }));
  readonly lines = computed(() => {
    const left = this.step() === 'done' ? this.savedLeft() : this.owed() - this.cents();
    return [
      { label: this.i18n.t('pb.still_owed'), value: left > 0 ? pesos(left) : this.i18n.t('pb.all_paid'), strong: true },
      { label: this.i18n.t('cash.you_will_hold'), value: pesos(this.myCash() + this.cents()) },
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
    const b = this.bal();
    if (!b) return;
    this.busy.set(true);
    this.savedParty.set(b.advance.partyId);
    this.savedLeft.set(b.balanceCents - this.cents());
    const r = await this.books.submit('advance_repay_cash', { advanceId: b.advance.id, amountCents: this.cents() });
    this.busy.set(false);
    if (!r.ok) this.error.set(this.i18n.t(errorKey(r.error)));
    else this.step.set('done');
  }
}
