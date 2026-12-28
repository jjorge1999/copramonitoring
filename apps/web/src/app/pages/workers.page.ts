import { Component, computed, inject, signal } from '@angular/core';
import { acceptedRateAt, openAdvancesFor, openRate, setting, workerPay, type Worker, type WorkerRate } from '@copra/core';
import { BooksService } from '../core/books.service';
import { kg, perKg, pesos } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { SessionService } from '../core/session.service';
import { NumberInput, ReadBack, SignaturePad, TopBar, errorKey } from '../ui/ui';

type Mode = 'list' | 'add' | 'accept' | 'pay' | 'rate';

/**
 * Workers who are not app users. Haulers bring copra to the warehouse and are
 * paid per kilo; their pay builds up from the purchases they hauled. Loaders
 * are paid per day. Each worker accepts their rate (finger signature) before
 * it counts. The site tablet for loaders' time comes in phase 2.
 */
@Component({
  selector: 'app-workers',
  imports: [TPipe, TopBar, NumberInput, ReadBack, SignaturePad],
  template: `
    <app-top [title]="'more.workers' | t" [back]="mode() === 'list' ? null : backFn" />
    <main class="page">
      @switch (mode()) {
        @case ('list') {
          @for (row of rows(); track row.worker.id) {
            <section class="card">
              <p class="sentence">{{ row.worker.name }} · {{ (row.worker.kind === 'hauler' ? 'workers.hauler' : 'workers.loader') | t }}</p>
              <p>{{ row.rateText }}</p>
              @if (row.worker.kind === 'hauler') {
                <p>{{ 'workers.hauled' | t: { kg: kg(row.pay.hauledG), earned: pesos(row.pay.earnedCents), due: pesos(row.pay.dueCents) } }}</p>
              }
              @if (row.pay.advanceOwedCents) {
                <p>{{ 'workers.owes' | t: { amount: pesos(row.pay.advanceOwedCents) } }}</p>
              }
              @if (row.offered) {
                <button type="button" class="btn primary big" (click)="startAccept(row.worker, row.offered)">{{ 'workers.accept_btn' | t: { name: row.worker.name } }}</button>
              }
              @if (row.pay.rate && (row.worker.kind === 'loader' || row.pay.dueCents > 0)) {
                <button type="button" class="btn big" (click)="startPay(row.worker)">{{ 'workers.pay_btn' | t }}</button>
              }
              <button type="button" class="btn small" (click)="startRate(row.worker)">{{ 'workers.rate_btn' | t }}</button>
            </section>
          } @empty {
            <p>{{ 'workers.none' | t }}</p>
          }
          <button type="button" class="btn primary big" (click)="startAdd()">{{ 'workers.add' | t }}</button>
        }

        @case ('add') {
          @if (!kind()) {
            <p class="q-text">{{ 'workers.what_kind' | t }}</p>
            <button type="button" class="btn big" (click)="chooseKind('hauler')">{{ 'workers.hauler_long' | t: { rate: perKg(defaultRate('hauler')) } }}</button>
            <button type="button" class="btn big" (click)="chooseKind('loader')">{{ 'workers.loader_long' | t }}</button>
          } @else if (!nameDone()) {
            <label class="q">
              <span class="q-text">{{ 'common.name' | t }}</span>
              <input class="search" [value]="name()" (input)="name.set($any($event.target).value)" />
            </label>
            <button type="button" class="btn primary big" [disabled]="!name().trim()" (click)="nameDone.set(true)">{{ 'common.next' | t }}</button>
          } @else if (!rateDone()) {
            <app-number [label]="(kind() === 'hauler' ? 'workers.rate_kg' : 'workers.rate_day') | t" unit="₱" [(value)]="rate" (enter)="rate() && rateDone.set(true)" />
            <button type="button" class="btn primary big" [disabled]="!rate()" (click)="rateDone.set(true)">{{ 'common.next' | t }}</button>
          } @else {
            <app-readback [sentence]="addSentence()" [warnings]="rateNeedsOwner() ? [('workers.needs_owner' | t)] : []" [error]="error()" (yes)="saveAdd()" (no)="mode.set('list')" />
          }
        }

        @case ('accept') {
          <section class="terms">
            <p>{{ acceptText() }}</p>
          </section>
          <app-signature [label]="'workers.sign' | t: { name: worker()?.name ?? '' }" (signed)="signature.set($event)" />
          @if (error()) {
            <p class="error">{{ error() }}</p>
          }
          <button type="button" class="btn yes big" [disabled]="!signature()" (click)="saveAccept()">{{ 'workers.accept_save' | t }}</button>
        }

        @case ('pay') {
          @if (worker()?.kind === 'loader' && days() == null) {
            <app-number [label]="'workers.days' | t" [unit]="'workers.day' | t" [(value)]="daysInput" (enter)="daysInput() && days.set(daysInput())" />
            <button type="button" class="btn primary big" [disabled]="!daysInput()" (click)="days.set(daysInput())">{{ 'common.next' | t }}</button>
          } @else {
            <app-readback [sentence]="paySentence()" [lines]="payLines()" [error]="error()" (yes)="savePay()" (no)="mode.set('list')" />
          }
        }

        @case ('rate') {
          @if (!rateDone()) {
            <app-number [label]="(worker()?.kind === 'hauler' ? 'workers.rate_kg' : 'workers.rate_day') | t" unit="₱" [(value)]="rate" (enter)="rate() && rateDone.set(true)" />
            <button type="button" class="btn primary big" [disabled]="!rate()" (click)="rateDone.set(true)">{{ 'common.next' | t }}</button>
          } @else {
            <app-readback [sentence]="rateSentence()" [warnings]="rateNeedsOwner() ? [('workers.needs_owner' | t)] : []" [error]="error()" (yes)="saveRate()" (no)="mode.set('list')" />
          }
        }
      }
    </main>
  `,
})
export class WorkersPage {
  private books = inject(BooksService);
  private session = inject(SessionService);
  private i18n = inject(I18n);
  readonly kg = kg;
  readonly pesos = pesos;
  readonly perKg = perKg;

  readonly mode = signal<Mode>('list');
  readonly worker = signal<Worker | null>(null);
  readonly offered = signal<WorkerRate | null>(null);
  readonly kind = signal<'hauler' | 'loader' | null>(null);
  readonly name = signal('');
  readonly nameDone = signal(false);
  readonly rate = signal<number | null>(null);
  readonly rateDone = signal(false);
  readonly signature = signal<string | null>(null);
  readonly daysInput = signal<number | null>(null);
  readonly days = signal<number | null>(null);
  readonly error = signal('');

  readonly backFn = () => this.mode.set('list');

  readonly rows = computed(() => {
    const s = this.books.state();
    const now = new Date().toISOString();
    const pay = workerPay(s, now);
    return s.worker.map((w) => {
      const p = pay.find((x) => x.worker.id === w.id)!;
      const open = openRate(s, w.id);
      const accepted = acceptedRateAt(s, w.id, now);
      let rateText = accepted ? this.rateText(accepted) : this.i18n.t('workers.no_rate');
      if (open?.status === 'pending') rateText += ` · ${this.i18n.t('workers.rate_pending', { rate: this.rateText(open) })}`;
      if (open?.status === 'offered') rateText += ` · ${this.i18n.t('workers.rate_offered', { rate: this.rateText(open) })}`;
      return { worker: w, pay: p, rateText, offered: open?.status === 'offered' ? open : null };
    });
  });

  rateText(r: WorkerRate) {
    return r.payType === 'per_kg' ? perKg(r.rateCents) : `${pesos(r.rateCents)}/${this.i18n.t('workers.day')}`;
  }

  defaultRate(kind: 'hauler' | 'loader') {
    return setting(this.books.state(), kind === 'hauler' ? 'default_haul_cents_per_kg' : 'default_daily_cents');
  }

  readonly rateCents = computed(() => Math.round((this.rate() ?? 0) * 100));
  readonly rateNeedsOwner = computed(() => {
    const kind = this.mode() === 'add' ? this.kind() : this.worker()?.kind;
    return !this.session.isOwner() && !!kind && this.rateCents() !== this.defaultRate(kind);
  });

  private resetForm() {
    this.error.set('');
    this.kind.set(null);
    this.name.set('');
    this.nameDone.set(false);
    this.rate.set(null);
    this.rateDone.set(false);
    this.signature.set(null);
    this.daysInput.set(null);
    this.days.set(null);
  }

  startAdd() {
    this.resetForm();
    this.mode.set('add');
  }

  chooseKind(k: 'hauler' | 'loader') {
    this.kind.set(k);
    const def = this.defaultRate(k);
    this.rate.set(def ? def / 100 : null);
  }

  readonly addSentence = computed(() => {
    const kind = this.kind();
    if (!kind) return '';
    const rate = kind === 'hauler' ? perKg(this.rateCents()) : `${pesos(this.rateCents())}/${this.i18n.t('workers.day')}`;
    return this.i18n.t('workers.add_readback', { name: this.name().trim(), kind: this.i18n.t(kind === 'hauler' ? 'workers.hauler' : 'workers.loader'), rate });
  });

  async saveAdd() {
    const r = await this.books.submit('add_worker', { name: this.name().trim(), kind: this.kind(), rateCents: this.rateCents() });
    if (!r.ok) return this.error.set(this.i18n.t(errorKey(r.error)));
    this.mode.set('list');
  }

  startAccept(w: Worker, r: WorkerRate) {
    this.resetForm();
    this.worker.set(w);
    this.offered.set(r);
    this.mode.set('accept');
  }

  readonly acceptText = computed(() => {
    const r = this.offered();
    const w = this.worker();
    if (!r || !w) return '';
    return this.i18n.t(r.payType === 'per_kg' ? 'workers.accept_kg' : 'workers.accept_day', { name: w.name, rate: this.rateText(r) });
  });

  async saveAccept() {
    const r = await this.books.submit('accept_rate', { rateId: this.offered()!.id, signature: this.signature() });
    if (!r.ok) return this.error.set(this.i18n.t(errorKey(r.error)));
    this.mode.set('list');
  }

  startPay(w: Worker) {
    this.resetForm();
    this.worker.set(w);
    this.mode.set('pay');
  }

  /** What the pay comes to: hauling pay due, or days × rate, minus any advance. */
  readonly payCalc = computed(() => {
    const w = this.worker();
    if (!w) return null;
    const s = this.books.state();
    const now = new Date().toISOString();
    const p = workerPay(s, now).find((x) => x.worker.id === w.id)!;
    const gross = w.kind === 'hauler' ? p.dueCents : Math.round((this.days() ?? 0) * (p.rate?.rateCents ?? 0));
    const owed = openAdvancesFor(s, 'worker', w.id, 'pay', now).reduce((sum, b) => sum + b.balanceCents, 0);
    const deduct = Math.min(gross, owed);
    return { gross, deduct, cash: gross - deduct };
  });

  readonly paySentence = computed(() => this.i18n.t('workers.pay_readback', { name: this.worker()?.name ?? '', amount: pesos(this.payCalc()?.cash ?? 0) }));
  readonly payLines = computed(() => {
    const c = this.payCalc();
    if (!c) return [];
    return [
      { label: this.i18n.t(this.worker()?.kind === 'hauler' ? 'workers.l_hauling' : 'workers.l_days', { days: this.days() ?? 0 }), value: pesos(c.gross) },
      ...(c.deduct ? [{ label: this.i18n.t('buy.l_advance'), value: `−${pesos(c.deduct)}` }] : []),
      { label: this.i18n.t('buy.l_cash'), value: pesos(c.cash), strong: true },
    ];
  });

  async savePay() {
    const w = this.worker()!;
    const c = this.payCalc()!;
    const r = await this.books.submit('pay_worker', {
      workerId: w.id,
      ...(w.kind === 'hauler' ? { grossCents: c.gross } : { days: this.days() }),
      advanceDeductCents: c.deduct,
    });
    if (!r.ok) return this.error.set(this.i18n.t(errorKey(r.error)));
    this.mode.set('list');
  }

  startRate(w: Worker) {
    this.resetForm();
    this.worker.set(w);
    const current = acceptedRateAt(this.books.state(), w.id);
    this.rate.set(current ? current.rateCents / 100 : this.defaultRate(w.kind) / 100 || null);
    this.mode.set('rate');
  }

  readonly rateSentence = computed(() => {
    const w = this.worker();
    if (!w) return '';
    const rate = w.kind === 'hauler' ? perKg(this.rateCents()) : `${pesos(this.rateCents())}/${this.i18n.t('workers.day')}`;
    return this.i18n.t('workers.rate_readback', { name: w.name, rate });
  });

  async saveRate() {
    const r = await this.books.submit('set_worker_rate', { workerId: this.worker()!.id, rateCents: this.rateCents() });
    if (!r.ok) return this.error.set(this.i18n.t(errorKey(r.error)));
    this.mode.set('list');
  }
}
