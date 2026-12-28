import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { BooksService } from '../core/books.service';
import { date, manilaDay, pesos } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { farmerItems, nameOf } from '../core/names';
import { SessionService } from '../core/session.service';
import { NumberInput, PickList, ReadBack, TopBar, errorKey } from '../ui/ui';

/**
 * Advance: who, how much, when it is paid back. The manager's advance goes to
 * the owners as a request; an owner's goes straight to signing.
 * Interest, if any, is set by the owner on the signing screen.
 */
@Component({
  selector: 'app-advance',
  imports: [TPipe, TopBar, PickList, NumberInput, ReadBack, RouterLink],
  template: `
    <app-top [title]="'adv.title' | t" [back]="step() === 'type' || step() === 'done' ? null : backFn" />
    <main class="page">
      @switch (step()) {
        @case ('type') {
          <p class="q-text">{{ 'adv.to_whom' | t }}</p>
          <button type="button" class="btn big" (click)="partyType.set('farmer'); step.set('who')">{{ 'adv.farmer' | t }}</button>
          <button type="button" class="btn big" (click)="partyType.set('worker'); step.set('who')">{{ 'adv.worker' | t }}</button>
        }
        @case ('who') {
          <app-pick
            [label]="'adv.who' | t"
            [items]="parties()"
            [selected]="partyId()"
            [addLabel]="partyType() === 'farmer' ? ('buy.new_farmer' | t) : ''"
            (picked)="partyId.set($event); step.set('amount')"
            (added)="addFarmer($event)"
          />
          @if (partyType() === 'worker' && !parties().length) {
            <a class="btn big" routerLink="/workers">{{ 'more.workers' | t }}</a>
          }
        }
        @case ('amount') {
          <app-number [label]="'adv.how_much' | t" unit="₱" [(value)]="amount" (enter)="amount() && step.set('due')" />
          <button type="button" class="btn primary big" [disabled]="!amount()" (click)="step.set('due')">{{ 'common.next' | t }}</button>
        }
        @case ('due') {
          <p class="q-text">{{ 'adv.due' | t }}</p>
          @for (o of dueOptions; track o.days) {
            <button type="button" class="btn big" (click)="setDue(o.days)">{{ o.key | t }}</button>
          }
          <label class="q">
            <span class="q-text">{{ 'adv.pick_date' | t }}</span>
            <input class="num" type="date" [min]="today" (change)="dueDate.set($any($event.target).value); dueDate() && step.set('how')" />
          </label>
        }
        @case ('how') {
          <p class="q-text">{{ 'adv.how_back' | t }}</p>
          <button type="button" class="btn big" (click)="repayment.set(partyType() === 'farmer' ? 'sales' : 'pay'); step.set('check')">
            {{ (partyType() === 'farmer' ? 'adv.from_sales' : 'adv.from_pay') | t }}
          </button>
          <button type="button" class="btn big" (click)="repayment.set('cash'); step.set('check')">{{ 'adv.in_cash' | t }}</button>
        }
        @case ('check') {
          <app-readback
            [sentence]="sentence()"
            [lines]="lines()"
            [error]="error()"
            [busy]="busy()"
            [yesLabel]="(session.isOwner() ? 'adv.yes_sign' : 'adv.yes_send') | t"
            (yes)="save()"
            (no)="step.set('type')"
          />
        }
        @case ('done') {
          <p class="saved">{{ 'adv.sent' | t }}</p>
          <a class="btn primary big" routerLink="/">{{ 'common.home' | t }}</a>
        }
      }
    </main>
  `,
})
export class AdvancePage {
  private books = inject(BooksService);
  readonly session = inject(SessionService);
  private i18n = inject(I18n);
  private router = inject(Router);
  readonly today = manilaDay();
  readonly dueOptions = [
    { days: 14, key: 'adv.due_2w' as const },
    { days: 30, key: 'adv.due_1m' as const },
    { days: 60, key: 'adv.due_2m' as const },
    { days: 90, key: 'adv.due_3m' as const },
  ];

  readonly step = signal<'type' | 'who' | 'amount' | 'due' | 'how' | 'check' | 'done'>('type');
  readonly partyType = signal<'farmer' | 'worker'>('farmer');
  readonly partyId = signal<string | null>(null);
  readonly amount = signal<number | null>(null);
  readonly dueDate = signal('');
  readonly repayment = signal<'sales' | 'pay' | 'cash'>('sales');
  readonly error = signal('');
  readonly busy = signal(false);

  readonly backFn = () => {
    const order = ['type', 'who', 'amount', 'due', 'how', 'check'] as const;
    const i = order.indexOf(this.step() as (typeof order)[number]);
    this.step.set(order[Math.max(0, i - 1)]!);
  };

  readonly parties = computed(() => {
    const s = this.books.state();
    if (this.partyType() === 'farmer') return farmerItems(s);
    return s.worker.filter((w) => !w.removedAt).map((w) => ({ id: w.id, label: w.name, sub: this.i18n.t(w.kind === 'hauler' ? 'workers.hauler' : 'workers.loader') }));
  });

  async addFarmer(name: string) {
    const r = await this.books.submit('add_farmer', { name });
    if (r.ok) {
      this.partyId.set(r.id);
      this.step.set('amount');
    }
  }

  setDue(days: number) {
    this.dueDate.set(manilaDay(days));
    this.step.set('how');
  }

  readonly cents = computed(() => Math.round((this.amount() ?? 0) * 100));
  readonly sentence = computed(() =>
    this.i18n.t(this.session.isOwner() ? 'adv.readback_owner' : 'adv.readback_manager', {
      name: nameOf(this.books.state(), this.partyId()),
      amount: pesos(this.cents()),
    }),
  );
  readonly lines = computed(() => [
    { label: this.i18n.t('adv.l_amount'), value: pesos(this.cents()), strong: true },
    { label: this.i18n.t('adv.l_due'), value: this.dueDate() ? date(this.dueDate()) : '' },
    { label: this.i18n.t('adv.l_back'), value: this.i18n.t(this.repayment() === 'sales' ? 'adv.from_sales' : this.repayment() === 'pay' ? 'adv.from_pay' : 'adv.in_cash') },
    { label: this.i18n.t('adv.l_interest'), value: this.i18n.t('adv.interest_at_sign') },
  ]);

  async save() {
    this.busy.set(true);
    const r = await this.books.submit('advance_create', {
      partyType: this.partyType(),
      partyId: this.partyId(),
      amountCents: this.cents(),
      dueDate: this.dueDate(),
      repayment: this.repayment(),
    });
    this.busy.set(false);
    if (!r.ok) {
      this.error.set(this.i18n.t(errorKey(r.error)));
      return;
    }
    if (this.session.isOwner()) void this.router.navigate(['/advance', r.id, 'sign']);
    else this.step.set('done');
  }
}
