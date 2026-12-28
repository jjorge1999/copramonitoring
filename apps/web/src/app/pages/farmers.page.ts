import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { farmerStatement, manilaDate, manilaMonth, previousMonth } from '@copra/core';
import { BooksService } from '../core/books.service';
import { date, kg, pesos } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { nameOf } from '../core/names';
import { TopBar } from '../ui/ui';

/** Farmers, most copra first, with what each still owes on advances. */
@Component({
  selector: 'app-farmers',
  imports: [TPipe, TopBar, RouterLink],
  template: `
    <app-top [title]="'farm.title' | t" />
    <main class="page">
      <ul class="rows">
        @for (r of rows(); track r.id) {
          <li>
            <div class="row-main">
              <a [routerLink]="['/farmer', r.id]">{{ r.name }}</a>
            </div>
            <small>{{ 'farm.sub' | t: { kg: kg(r.grossG), owed: pesos(r.owed) } }}</small>
          </li>
        } @empty {
          <li>{{ 'list.empty' | t }}</li>
        }
      </ul>
    </main>
  `,
})
export class FarmersPage {
  private books = inject(BooksService);
  readonly kg = kg;
  readonly pesos = pesos;
  readonly rows = computed(() => {
    const s = this.books.state();
    const now = new Date().toISOString();
    return s.farmer
      .map((f) => {
        const st = farmerStatement(s, f.id, '0000-01-01', '9999-12-31', now);
        return { id: f.id, name: f.name, grossG: st.grossG, owed: st.advanceOwedCents };
      })
      .sort((a, b) => b.grossG - a.grossG || a.name.localeCompare(b.name));
  });
}

/** A farmer's statement for a month (or all time), printable for the farmer. */
@Component({
  selector: 'app-farmer',
  imports: [TPipe, TopBar],
  template: `
    <app-top [title]="'farm.statement' | t: { name: name() }" />
    <main class="page">
      <div class="langs no-print">
        <button type="button" class="chip" [class.on]="period() === 'this'" (click)="period.set('this')">{{ 'farm.this_month' | t }}</button>
        <button type="button" class="chip" [class.on]="period() === 'last'" (click)="period.set('last')">{{ 'farm.last_month' | t }}</button>
        <button type="button" class="chip" [class.on]="period() === 'all'" (click)="period.set('all')">{{ 'farm.all' | t }}</button>
      </div>
      @if (statement(); as st) {
        <dl class="readback">
          <div class="line"><dt>{{ 'farm.l_sold' | t }}</dt><dd>{{ kg(st.grossG) }}</dd></div>
          <div class="line"><dt>{{ 'farm.l_net' | t }}</dt><dd>{{ kg(st.netG) }}</dd></div>
          <div class="line"><dt>{{ 'farm.l_amount' | t }}</dt><dd>{{ pesos(st.amountCents) }}</dd></div>
          <div class="line"><dt>{{ 'farm.l_cash' | t }}</dt><dd>{{ pesos(st.cashPaidCents) }}</dd></div>
          <div class="line"><dt>{{ 'farm.l_advance' | t }}</dt><dd>{{ pesos(st.advanceDeductedCents) }}</dd></div>
          <div class="line strong"><dt>{{ 'farm.l_owed' | t }}</dt><dd>{{ pesos(st.advanceOwedCents) }}</dd></div>
        </dl>
        <h2>{{ 'farm.purchases' | t }}</h2>
        <ul class="rows">
          @for (p of st.purchases; track p.id) {
            <li>
              <div class="row-main">
                <span>{{ date(p.createdAt) }} · {{ p.ticketNo }}</span>
                <strong>{{ pesos(p.amountCents) }}</strong>
              </div>
              <small>{{ kg(p.grossG) }} → {{ kg(p.netG) }}</small>
            </li>
          } @empty {
            <li>{{ 'list.empty' | t }}</li>
          }
        </ul>
        <h2>{{ 'farm.advances' | t }}</h2>
        <ul class="rows">
          @for (b of st.advances; track b.advance.id) {
            <li>
              <small>{{ 'farm.adv_line' | t: { date: date(b.advance.signedAt ?? b.advance.createdAt), amount: pesos(b.advance.amountCents), interest: pesos(b.advance.interestCents), paid: pesos(b.repaidCents), owed: pesos(b.balanceCents) } }}</small>
            </li>
          } @empty {
            <li>{{ 'list.empty' | t }}</li>
          }
        </ul>
      }
      <button type="button" class="btn big no-print" (click)="print()">{{ 'common.print' | t }}</button>
    </main>
  `,
})
export class FarmerPage {
  readonly id = input.required<string>();
  private books = inject(BooksService);
  readonly i18n = inject(I18n);
  readonly kg = kg;
  readonly pesos = pesos;
  readonly date = date;
  readonly period = signal<'this' | 'last' | 'all'>('this');

  readonly name = computed(() => nameOf(this.books.state(), this.id()));
  readonly statement = computed(() => {
    const now = new Date().toISOString();
    const month = manilaMonth(now);
    const p = this.period();
    const m = p === 'last' ? previousMonth(month) : month;
    const from = p === 'all' ? '0000-01-01' : `${m}-01`;
    const to = p === 'all' ? manilaDate(now) : `${m}-31`;
    return farmerStatement(this.books.state(), this.id(), from, to, now);
  });

  print() {
    window.print();
  }
}
