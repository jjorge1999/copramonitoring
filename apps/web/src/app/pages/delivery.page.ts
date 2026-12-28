import { Component, computed, inject, input, signal } from '@angular/core';
import { deliveryReport, splitProfit } from '@copra/core';
import { BooksService } from '../core/books.service';
import { dateTime, kg, perKg, pesos } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { nameOf } from '../core/names';
import { SessionService } from '../core/session.service';
import { TopBar, errorKey } from '../ui/ui';
import { pct } from './shareholders.page';

/**
 * One truck: weight on our scale and the buyer's, what moisture explains, and
 * what the truck made after copra cost, trucking and the loaders who loaded it.
 */
@Component({
  selector: 'app-delivery',
  imports: [TPipe, TopBar],
  template: `
    @if (report(); as r) {
      <app-top [title]="'del.title' | t: { ticket: r.delivery.ticketNo }" />
      <main class="page">
        <p class="sentence">{{ name(r.delivery.buyerId) }}{{ r.delivery.settledAt ? ' · ' + dateTime(r.delivery.settledAt) : '' }}</p>
        <h2>{{ 'del.money' | t }}</h2>
        @if (r.marginCents == null) {
          <p class="warn">{{ 'del.not_settled' | t }}</p>
        }
        <dl class="readback">
          @if (r.delivery.receivedCents != null) {
            <div class="line"><dt>{{ 'del.l_received' | t }}</dt><dd>{{ pesos(r.delivery.receivedCents) }}</dd></div>
          }
          <div class="line"><dt>{{ 'del.l_cost' | t }}</dt><dd>−{{ pesos(r.costCents) }}</dd></div>
          <div class="line"><dt>{{ 'del.l_trucking' | t }}</dt><dd>−{{ pesos(r.delivery.haulingCents) }}</dd></div>
          @if (r.loaderPayCents) {
            <div class="line"><dt>{{ 'del.l_loaders' | t }}</dt><dd>−{{ pesos(r.loaderPayCents) }}</dd></div>
          }
          @if (r.marginCents != null) {
            <div class="line strong"><dt>{{ 'del.l_margin' | t }}</dt><dd>{{ pesos(r.marginCents) }}</dd></div>
          }
          @if (r.marginPerKgCents != null) {
            <div class="line"><dt>{{ 'del.l_margin_kg' | t }}</dt><dd>{{ perKg(r.marginPerKgCents) }}</dd></div>
          }
        </dl>
        @if (shares(); as sh) {
          <h2>{{ 'sh.slip' | t }}</h2>
          <dl class="readback">
            @for (l of sh.lines; track l.shareholderId) {
              @if (l.kind === 'fixed') {
                <div class="line"><dt>{{ name(l.shareholderId) }} · {{ 'sh.fixed_line' | t: { amount: pesos(l.fixedCents ?? 0) } }}</dt><dd>{{ pesos(l.amountCents) }}</dd></div>
              }
            }
            @if (hasPercent()) {
              <div class="line strong"><dt>{{ 'sh.slip_rest' | t }}</dt><dd>{{ pesos(sh.remainderCents) }}</dd></div>
            }
            @for (l of sh.lines; track l.shareholderId) {
              @if (l.kind === 'percent') {
                <div class="line"><dt>{{ name(l.shareholderId) }} · {{ pct(l.percentBp ?? 0) }}%</dt><dd>{{ pesos(l.amountCents) }}</dd></div>
              }
            }
          </dl>
          @if (sh.shortfall) {
            <p class="warn">{{ 'sh.slip_short' | t }}</p>
            <p>{{ sh.fixedPaid ? ('sh.slip_paid' | t) : ('sh.slip_not_paid' | t: { name: name(sh.choiceBy) }) }}</p>
            @if (isOwner()) {
              <p class="q-text">{{ 'sh.slip_ask' | t }}</p>
              <div class="segmented">
                <button type="button" class="seg" [class.on]="sh.fixedPaid" [disabled]="busy()" (click)="choose(true)">{{ 'sh.slip_yes' | t }}</button>
                <button type="button" class="seg" [class.on]="!sh.fixedPaid" [disabled]="busy()" (click)="choose(false)">{{ 'sh.slip_no' | t }}</button>
              </div>
              @if (error()) {
                <p class="error">{{ error() }}</p>
              }
            }
          }
        }
        <details class="more-details" [open]="!!r.unexplainedG">
          <summary>{{ 'del.weights' | t }}</summary>
        <dl class="readback">
          <div class="line"><dt>{{ 'del.l_loaded' | t }}</dt><dd>{{ kg(r.delivery.loadedG ?? 0) }}</dd></div>
          @if (r.delivery.buyerGrossG != null) {
            <div class="line"><dt>{{ 'del.l_buyer' | t }}</dt><dd>{{ kg(r.delivery.buyerGrossG) }}</dd></div>
          }
          @if (r.expectedBuyerG != null) {
            <div class="line"><dt>{{ 'del.l_expected' | t }}</dt><dd>{{ kg(r.expectedBuyerG) }}</dd></div>
          }
          @if (r.unexplainedG != null) {
            <div class="line strong"><dt>{{ 'del.l_unexplained' | t }}</dt><dd>{{ kg(r.unexplainedG) }}</dd></div>
          }
        </dl>
        </details>
        @if (crew()) {
          <p>{{ 'del.crew' | t: { names: crew() } }}</p>
        }
      </main>
    } @else {
      <app-top [title]="'list.deliveries' | t" />
      <main class="page"><p>{{ 'err.not_found' | t }}</p></main>
    }
  `,
})
export class DeliveryPage {
  readonly id = input.required<string>();
  private books = inject(BooksService);
  readonly i18n = inject(I18n);
  readonly kg = kg;
  readonly pesos = pesos;
  readonly perKg = perKg;
  readonly dateTime = dateTime;

  readonly report = computed(() => deliveryReport(this.books.state(), this.id()));
  private session = inject(SessionService);
  readonly pct = pct;
  readonly busy = signal(false);
  readonly error = signal('');
  readonly isOwner = computed(() => this.session.isOwner());
  /** Shareholders' part of this truck's profit, once it is settled and shares are set. */
  readonly shares = computed(() => {
    const r = this.report();
    return r && r.marginCents != null ? splitProfit(this.books.state(), r.delivery, r.marginCents) : null;
  });
  readonly hasPercent = computed(() => !!this.shares()?.lines.some((l) => l.kind === 'percent'));

  async choose(payFixed: boolean) {
    const d = this.report()?.delivery;
    if (!d || this.busy() || this.shares()?.fixedPaid === payFixed) return;
    this.busy.set(true);
    const r = await this.books.submit('share_choice', { deliveryId: d.id, payFixed });
    this.busy.set(false);
    this.error.set(r.ok ? '' : this.i18n.t(errorKey(r.error)));
  }

  readonly crew = computed(() => [...new Set((this.report()?.crew ?? []).map((c) => this.name(c.workerId)))].join(', '));

  name(id: string | null) {
    return nameOf(this.books.state(), id);
  }
}
