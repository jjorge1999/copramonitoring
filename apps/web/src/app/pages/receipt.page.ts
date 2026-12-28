import { Component, computed, inject, input } from '@angular/core';
import { advanceBalances } from '@copra/core';
import { BooksService } from '../core/books.service';
import { dateTime, kg, perKg, pesos, pct } from '../core/format';
import { TPipe } from '../core/i18n';
import { nameOf } from '../core/names';
import { TopBar } from '../ui/ui';

/** A printable purchase ticket for the farmer, or the signed advance agreement. */
@Component({
  selector: 'app-receipt',
  imports: [TPipe, TopBar],
  template: `
    <app-top [title]="(kind() === 'purchase' ? 'receipt.ticket' : 'receipt.agreement') | t" />
    <main class="page receipt">
      @if (purchase(); as p) {
        <h2>{{ 'receipt.ticket' | t }} {{ p.ticketNo }}</h2>
        <dl>
          <div class="line"><dt>{{ 'common.date' | t }}</dt><dd>{{ dateTime(p.createdAt) }}</dd></div>
          <div class="line"><dt>{{ 'receipt.farmer' | t }}</dt><dd>{{ name(p.farmerId) }}</dd></div>
          <div class="line"><dt>{{ 'buy.l_mode' | t }}</dt><dd>{{ (p.mode === 'pickup' ? 'buy.pickup' : 'buy.delivered') | t }}</dd></div>
          <div class="line"><dt>{{ 'buy.l_gross' | t }}</dt><dd>{{ kg(p.grossG) }}</dd></div>
          <div class="line"><dt>{{ 'buy.l_moisture' | t }}</dt><dd>{{ pct(p.moistureTenths) }} → −{{ pct(p.deductionBp / 10) }} ({{ kg(p.deductionG) }})</dd></div>
          <div class="line"><dt>{{ 'buy.l_net' | t }}</dt><dd>{{ kg(p.netG) }}</dd></div>
          <div class="line"><dt>{{ 'buy.l_price' | t }}</dt><dd>{{ perKg(p.priceCentsPerKg) }}</dd></div>
          <div class="line"><dt>{{ 'buy.l_amount' | t }}</dt><dd>{{ pesos(p.amountCents) }}</dd></div>
          @if (p.advanceDeductedCents) {
            <div class="line"><dt>{{ 'buy.l_advance' | t }}</dt><dd>−{{ pesos(p.advanceDeductedCents) }}</dd></div>
          }
          <div class="line strong"><dt>{{ 'buy.l_cash' | t }}</dt><dd>{{ pesos(p.cashPaidCents) }}</dd></div>
          <div class="line"><dt>{{ 'receipt.paid_by' | t }}</dt><dd>{{ name(p.paidBy) }}</dd></div>
        </dl>
        @if (p.voidedAt) {
          <p class="error">{{ 'list.voided' | t: { why: p.voidReason ?? '' } }}</p>
        }
      }
      @if (advance(); as a) {
        <p class="terms-print">{{ a.termsText }}</p>
        @if (balance(); as b) {
          <h2>{{ 'receipt.statement' | t }}</h2>
          <dl class="readback">
            <div class="line"><dt>{{ 'receipt.l_principal' | t }}</dt><dd>{{ pesos(a.amountCents) }}</dd></div>
            <div class="line"><dt>{{ 'receipt.l_interest' | t }}</dt><dd>{{ pesos(a.interestCents) }}</dd></div>
            <div class="line"><dt>{{ 'receipt.l_total' | t }}</dt><dd>{{ pesos(b.totalDueCents) }}</dd></div>
            <div class="line"><dt>{{ 'receipt.l_paid_interest' | t }}</dt><dd>{{ pesos(b.interestPaidCents) }}</dd></div>
            <div class="line"><dt>{{ 'receipt.l_paid_principal' | t }}</dt><dd>{{ pesos(b.principalPaidCents) }}</dd></div>
            <div class="line strong"><dt>{{ 'receipt.l_balance' | t }}</dt><dd>{{ pesos(b.balanceCents) }}</dd></div>
          </dl>
        }
        <div class="sigs">
          <figure>
            @if (a.borrowerSignature) {
              <img [src]="a.borrowerSignature" alt="" />
            }
            <figcaption>{{ name(a.partyId) }}</figcaption>
          </figure>
          <figure>
            @if (a.ownerSignature) {
              <img [src]="a.ownerSignature" alt="" />
            }
            <figcaption>{{ name(a.signedBy) }}</figcaption>
          </figure>
        </div>
        <p class="hint">{{ 'receipt.signed' | t: { when: a.signedAt ? dateTime(a.signedAt) : '', device: a.signedDevice ?? '' } }}</p>
        @if (a.docHash) {
          <p class="hint mono">{{ 'receipt.hash' | t }} {{ a.docHash }}</p>
        } @else {
          <p class="hint">{{ 'receipt.hash_pending' | t }}</p>
        }
      }
      <button type="button" class="btn big no-print" (click)="print()">{{ 'common.print' | t }}</button>
    </main>
  `,
})
export class ReceiptPage {
  readonly kind = input.required<'purchase' | 'advance'>();
  readonly id = input.required<string>();
  private books = inject(BooksService);
  readonly dateTime = dateTime;
  readonly kg = kg;
  readonly pesos = pesos;
  readonly perKg = perKg;
  readonly pct = pct;

  readonly purchase = computed(() => (this.kind() === 'purchase' ? (this.books.state().purchase.find((p) => p.id === this.id()) ?? null) : null));
  readonly advance = computed(() => (this.kind() === 'advance' ? (this.books.state().advance.find((a) => a.id === this.id()) ?? null) : null));
  /** Principal, interest, what was paid toward each (interest first) and what is still owed. */
  readonly balance = computed(() => {
    const a = this.advance();
    return a ? (advanceBalances(this.books.state(), new Date().toISOString()).find((b) => b.advance.id === a.id) ?? null) : null;
  });

  name(id: string | null) {
    return nameOf(this.books.state(), id);
  }

  print() {
    window.print();
  }
}
