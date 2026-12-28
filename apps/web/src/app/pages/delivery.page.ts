import { Component, computed, inject, input } from '@angular/core';
import { deliveryReport } from '@copra/core';
import { BooksService } from '../core/books.service';
import { dateTime, kg, perKg, pesos } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { nameOf } from '../core/names';
import { TopBar } from '../ui/ui';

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
        <h2>{{ 'del.weights' | t }}</h2>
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
          <div class="line"><dt>{{ 'del.l_loaders' | t }}</dt><dd>−{{ pesos(r.loaderPayCents) }}</dd></div>
          @if (r.marginCents != null) {
            <div class="line strong"><dt>{{ 'del.l_margin' | t }}</dt><dd>{{ pesos(r.marginCents) }}</dd></div>
          }
          @if (r.marginPerKgCents != null) {
            <div class="line"><dt>{{ 'del.l_margin_kg' | t }}</dt><dd>{{ perKg(r.marginPerKgCents) }}</dd></div>
          }
        </dl>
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
  readonly crew = computed(() => [...new Set((this.report()?.crew ?? []).map((c) => this.name(c.workerId)))].join(', '));

  name(id: string | null) {
    return nameOf(this.books.state(), id);
  }
}
