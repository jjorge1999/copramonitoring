import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BooksService } from '../core/books.service';
import { date, perKg, pesos } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { nameOf } from '../core/names';
import { TopBar, errorKey } from '../ui/ui';

/** Requests from the manager: one plain sentence each, Approve or Decline. */
@Component({
  selector: 'app-approvals',
  imports: [TPipe, TopBar, RouterLink],
  template: `
    <app-top [title]="'appr.title' | t" />
    <main class="page">
      @for (r of pending(); track r.id) {
        <section class="card">
          <p class="sentence">{{ r.text }}</p>
          <div class="yes-no">
            <button type="button" class="btn no" (click)="decide(r.id, false)">{{ 'appr.decline' | t }}</button>
            <button type="button" class="btn yes" (click)="decide(r.id, true)">{{ 'appr.approve' | t }}</button>
          </div>
        </section>
      } @empty {
        <p>{{ 'appr.none' | t }}</p>
      }
      @for (a of toSign(); track a.id) {
        <a class="btn primary big" [routerLink]="['/advance', a.id, 'sign']">{{ 'appr.sign_now' | t: { name: nameOf(a.partyId), amount: pesos(a.amountCents) } }}</a>
      }
      @if (error()) {
        <p class="error">{{ error() }}</p>
      }
    </main>
  `,
})
export class ApprovalsPage {
  private books = inject(BooksService);
  private i18n = inject(I18n);
  readonly pesos = pesos;
  readonly error = signal('');

  nameOf(id: string) {
    return nameOf(this.books.state(), id);
  }

  readonly pending = computed(() => {
    const s = this.books.state();
    return s.request
      .filter((r) => r.status === 'pending')
      .map((r) => {
        const by = nameOf(s, r.requestedBy);
        if (r.type === 'buy_price') return { id: r.id, text: this.i18n.t('appr.price', { by, price: perKg(r.centsPerKg ?? 0) }) };
        if (r.type === 'advance') {
          const a = s.advance.find((x) => x.id === r.refId);
          return { id: r.id, text: this.i18n.t('appr.advance', { by, name: nameOf(s, a?.partyId), amount: pesos(a?.amountCents ?? 0), due: a ? date(a.dueDate) : '' }) };
        }
        const rate = s.worker_rate.find((x) => x.id === r.refId);
        const value = rate ? (rate.payType === 'per_kg' ? perKg(rate.rateCents) : `${pesos(rate.rateCents)}/${this.i18n.t('workers.day')}`) : '';
        return { id: r.id, text: this.i18n.t('appr.rate', { by, name: nameOf(s, rate?.workerId), rate: value }) };
      });
  });

  readonly toSign = computed(() => this.books.state().advance.filter((a) => a.status === 'approved' && !a.voidedAt));

  async decide(requestId: string, approve: boolean) {
    const r = await this.books.submit('decide_request', { requestId, approve });
    this.error.set(r.ok ? '' : this.i18n.t(errorKey(r.error)));
  }
}
