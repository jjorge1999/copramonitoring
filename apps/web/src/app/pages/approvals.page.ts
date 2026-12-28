import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BooksService } from '../core/books.service';
import { rateText } from '../core/pay-text';
import { date, perKg, pesos } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { nameOf } from '../core/names';
import { NumberInput, TopBar, errorKey } from '../ui/ui';

/** Requests from the manager: one plain sentence each, Approve or Decline. */
@Component({
  selector: 'app-approvals',
  imports: [TPipe, TopBar, RouterLink, NumberInput],
  template: `
    <app-top [title]="'appr.title' | t" />
    <main class="page">
      @for (r of pending(); track r.id) {
        <section class="card">
          <p class="sentence">{{ r.text }}</p>
          @if (choosing() === r.id) {
            <div class="q">
              <span class="q-text">{{ 'appr.interest_q' | t }}</span>
              <div class="pick-list">
                <button type="button" class="pick" [class.on]="type() === 'none'" (click)="type.set('none')">{{ 'sign.interest_none' | t }}</button>
                <button type="button" class="pick" [class.on]="type() === 'month'" (click)="type.set('month')">{{ 'sign.interest_month' | t }}</button>
                <button type="button" class="pick" [class.on]="type() === 'year'" (click)="type.set('year')">{{ 'sign.interest_year' | t }}</button>
              </div>
            </div>
            @if (type() !== 'none') {
              <app-number [label]="(type() === 'month' ? 'sign.rate_q_month' : 'sign.rate_q_year') | t" unit="%" [(value)]="ratePct" />
            }
            <p class="hint">{{ 'appr.manager_note' | t }}</p>
            <div class="yes-no">
              <button type="button" class="btn" (click)="choosing.set(null)">{{ 'setup.cancel' | t }}</button>
              <button type="button" class="btn yes" [disabled]="!rateOk()" (click)="decide(r.id, true)">{{ 'appr.approve_with' | t }}</button>
            </div>
          } @else if (declining() === r.id) {
            <!-- A decline can't be undone, so it is asked once more. -->
            <p class="warn">{{ 'appr.decline_q' | t }}</p>
            <div class="yes-no">
              <button type="button" class="btn" (click)="declining.set(null)">{{ 'setup.cancel' | t }}</button>
              <button type="button" class="btn no" (click)="decide(r.id, false)">{{ 'appr.decline_yes' | t }}</button>
            </div>
          } @else {
            <div class="yes-no">
              <button type="button" class="btn no" (click)="declining.set(r.id); choosing.set(null)">{{ 'appr.decline' | t }}</button>
              <button type="button" class="btn yes" (click)="r.advance ? startApprove(r.id) : decide(r.id, true)">{{ 'appr.approve' | t }}</button>
            </div>
          }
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
          return { id: r.id, advance: true, text: this.i18n.t('appr.advance', { by, name: nameOf(s, a?.partyId), amount: pesos(a?.amountCents ?? 0), due: a ? date(a.dueDate) : '' }) };
        }
        if (r.type === 'pay_adjust') {
          const a = s.pay_adjustment.find((x) => x.id === r.refId);
          return { id: r.id, text: this.i18n.t('appr.extra', { by, amount: pesos(a?.amountCents ?? 0), name: nameOf(s, a?.workerId), date: a ? date(a.date) : '', reason: a?.reason ?? '' }) };
        }
        const rate = s.worker_rate.find((x) => x.id === r.refId);
        const value = rate ? rateText(this.i18n, rate) : '';
        return { id: r.id, text: this.i18n.t('appr.rate', { by, name: nameOf(s, rate?.workerId), rate: value }) };
      });
  });

  readonly toSign = computed(() => this.books.state().advance.filter((a) => a.status === 'approved' && !a.voidedAt));

  /** Approving an advance asks the interest first, so the manager can hand it over on those terms. */
  readonly choosing = signal<string | null>(null);
  readonly declining = signal<string | null>(null);
  readonly type = signal<'none' | 'month' | 'year'>('none');
  readonly ratePct = signal<number | null>(null);
  readonly rateBp = computed(() => (this.type() === 'none' ? 0 : Math.round((this.ratePct() ?? 0) * 100)));
  readonly rateOk = computed(() => this.type() === 'none' || (this.rateBp() > 0 && this.rateBp() <= (this.type() === 'month' ? 1000 : 12000)));

  startApprove(requestId: string) {
    this.type.set('none');
    this.ratePct.set(null);
    this.choosing.set(requestId);
  }

  async decide(requestId: string, approve: boolean) {
    const interest = approve && this.choosing() === requestId && this.type() !== 'none' ? { interestType: this.type(), interestRateBp: this.rateBp() } : {};
    const r = await this.books.submit('decide_request', { requestId, approve, ...interest });
    this.error.set(r.ok ? '' : this.i18n.t(errorKey(r.error)));
    if (r.ok) {
      this.choosing.set(null);
      this.declining.set(null);
    }
  }
}
