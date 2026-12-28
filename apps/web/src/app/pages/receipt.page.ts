import { Component, computed, inject, input, signal } from '@angular/core';
import { advanceBalances, escposReceipt, type ReceiptLine } from '@copra/core';
import { bluetoothPrinterAvailable, printBluetooth } from '../core/bt-printer';
import { BooksService } from '../core/books.service';
import { dateTime, kg, perKg, pesos, pct } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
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
      @if (purchase() && btAvailable) {
        <button type="button" class="btn big no-print" (click)="printBt()">{{ 'bt.print' | t }}</button>
        @if (btError()) {
          <p class="error no-print">{{ 'bt.failed' | t }}</p>
        }
      }
    </main>
  `,
})
export class ReceiptPage {
  readonly kind = input.required<'purchase' | 'advance'>();
  readonly id = input.required<string>();
  private books = inject(BooksService);
  private i18n = inject(I18n);
  readonly btAvailable = bluetoothPrinterAvailable();
  readonly btError = signal(false);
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

  /** The purchase ticket as plain lines for a 58 mm Bluetooth printer. */
  ticketLines(): ReceiptLine[] {
    const p = this.purchase();
    if (!p) return [];
    const t = (k: Parameters<I18n['t']>[0]) => this.i18n.t(k);
    const lines: ReceiptLine[] = [
      { left: `${t('receipt.ticket')} ${p.ticketNo}`, bold: true, center: true },
      { left: dateTime(p.createdAt), center: true },
      { left: '' },
      { left: t('receipt.farmer'), right: this.name(p.farmerId) },
      { left: t('buy.l_mode'), right: t(p.mode === 'pickup' ? 'buy.pickup' : 'buy.delivered') },
      { left: t('buy.l_gross'), right: kg(p.grossG) },
      { left: t('buy.l_moisture'), right: `${pct(p.moistureTenths)} -${pct(p.deductionBp / 10)}` },
      { left: t('buy.l_net'), right: kg(p.netG) },
      { left: t('buy.l_price'), right: perKg(p.priceCentsPerKg) },
      { left: t('buy.l_amount'), right: pesos(p.amountCents) },
    ];
    if (p.advanceDeductedCents) lines.push({ left: t('buy.l_advance'), right: `-${pesos(p.advanceDeductedCents)}` });
    lines.push({ left: t('buy.l_cash'), right: pesos(p.cashPaidCents), bold: true });
    lines.push({ left: t('receipt.paid_by'), right: this.name(p.paidBy) });
    if (p.voidedAt) lines.push({ left: this.i18n.t('list.voided', { why: p.voidReason ?? '' }), bold: true });
    return lines;
  }

  async printBt() {
    this.btError.set(false);
    try {
      await printBluetooth(escposReceipt(this.ticketLines()));
    } catch {
      this.btError.set(true);
    }
  }
}
