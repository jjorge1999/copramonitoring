import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { amountFor, deductionGrams, kgToG, live, moistureDeduction, pctToTenths, sellPrice, setting, stockSummary, type Delivery } from '@copra/core';
import { BooksService } from '../core/books.service';
import { date, kg, manilaDay, perKg, pesos, pct, weight } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { buyerItems, nameOf } from '../core/names';
import { SessionService } from '../core/session.service';
import { NumberInput, PickList, ReadBack, TopBar, errorKey, type ReadLine } from '../ui/ui';

type Mode = 'menu' | 'load' | 'slip' | 'plan';

/**
 * Deliver has three parts: load a truck (kilos leave the bodega), enter the
 * buyer's slip when it comes back (their weight, moisture, price and the money
 * received), and schedule a delivery ahead.
 */
@Component({
  selector: 'app-deliver',
  imports: [TPipe, TopBar, PickList, NumberInput, ReadBack, RouterLink],
  template: `
    <app-top [title]="'deliver.title' | t" [back]="mode() === 'menu' || step() === 'done' ? null : backFn" />
    <main class="page">
      @if (step() === 'done') {
        <p class="saved">{{ savedText() }}</p>
        <button type="button" class="btn big" (click)="reset()">{{ 'deliver.title' | t }}</button>
        <a class="btn primary big" routerLink="/">{{ 'common.home' | t }}</a>
      } @else {
        @switch (mode()) {
          @case ('menu') {
            <p class="hint">{{ 'deliver.on_hand' | t: { kg: weight(onHandG()) } }}</p>
            @for (d of loaded(); track d.id) {
              <button type="button" class="btn big primary" (click)="startSlip(d)">
                {{ 'deliver.slip_for' | t: { buyer: nameOf(d.buyerId), kg: weight(d.loadedG ?? 0) } }}
              </button>
            }
            @for (d of planned(); track d.id) {
              <button type="button" class="btn big" (click)="startLoad(d)">
                {{ 'deliver.load_planned' | t: { buyer: nameOf(d.buyerId), date: date(d.plannedDate ?? '') } }}
              </button>
            }
            <button type="button" class="btn big primary" (click)="startLoad(null)">{{ 'deliver.load' | t }}</button>
            <button type="button" class="btn big" (click)="mode.set('plan'); step.set('buyer')">{{ 'deliver.plan' | t }}</button>
          }

          @case ('load') {
            @switch (step()) {
              @case ('buyer') {
                <app-pick [label]="'deliver.which_buyer' | t" [items]="buyers()" [selected]="buyerId()" [addLabel]="'deliver.new_buyer' | t" (picked)="buyerId.set($event); step.set('kg')" (added)="addBuyer($event, 'kg')" />
              }
              @case ('kg') {
                <app-number [label]="'deliver.kg_loaded' | t" unit="kg" [hint]="'deliver.on_hand' | t: { kg: kg(onHandG()) }" [(value)]="loadedKg" (enter)="loadedKg() && step.set('trucking')" />
                <button type="button" class="btn primary big" [disabled]="!loadedKg()" (click)="step.set('trucking')">{{ 'common.next' | t }}</button>
              }
              @case ('trucking') {
                <app-number [label]="'deliver.trucking' | t" unit="₱" [(value)]="trucking" (enter)="step.set('check')" />
                <button type="button" class="btn primary big" (click)="step.set('check')">{{ trucking() ? ('common.next' | t) : ('common.skip' | t) }}</button>
              }
              @case ('check') {
                <app-readback [sentence]="loadSentence()" [lines]="loadLines()" [warnings]="loadWarnings()" [error]="error()" [busy]="busy()" (yes)="saveLoad()" (no)="reset()" />
              }
            }
          }

          @case ('slip') {
            @switch (step()) {
              @case ('kg') {
                <app-number [label]="'deliver.buyer_kg' | t" unit="kg" [(value)]="buyerKg" (enter)="buyerKg() && step.set('moisture')" />
                <button type="button" class="btn primary big" [disabled]="!buyerKg()" (click)="step.set('moisture')">{{ 'common.next' | t }}</button>
              }
              @case ('moisture') {
                <app-number [label]="'deliver.buyer_moisture' | t" unit="%" [(value)]="buyerMoisture" (enter)="toPrice()" />
                <button type="button" class="btn primary big" [disabled]="buyerMoisture() == null || buyerMoisture()! >= 14" (click)="toPrice()">{{ 'common.next' | t }}</button>
              }
              @case ('price') {
                <app-number [label]="'deliver.buyer_price' | t" unit="₱/kg" [(value)]="buyerPrice" (enter)="toReceived()" />
                <button type="button" class="btn primary big" [disabled]="!buyerPrice()" (click)="toReceived()">{{ 'common.next' | t }}</button>
              }
              @case ('received') {
                <app-number [label]="'deliver.received' | t" unit="₱" [hint]="'deliver.expected' | t: { amount: pesos(slipCalc()?.expected ?? 0) }" [(value)]="received" (enter)="step.set('check')" />
                <button type="button" class="btn primary big" [disabled]="received() == null" (click)="step.set('check')">{{ 'common.next' | t }}</button>
              }
              @case ('check') {
                <app-readback [sentence]="slipSentence()" [lines]="slipLines()" [warnings]="slipWarnings()" [error]="error()" [busy]="busy()" (yes)="saveSlip()" (no)="reset()" />
              }
            }
          }

          @case ('plan') {
            @switch (step()) {
              @case ('buyer') {
                <app-pick [label]="'deliver.which_buyer' | t" [items]="buyers()" [selected]="buyerId()" [addLabel]="'deliver.new_buyer' | t" (picked)="buyerId.set($event); step.set('date')" (added)="addBuyer($event, 'date')" />
              }
              @case ('date') {
                <label class="q">
                  <span class="q-text">{{ 'deliver.when' | t }}</span>
                  <input class="num" type="date" [min]="today" [value]="planDate()" (input)="planDate.set($any($event.target).value)" />
                </label>
                <button type="button" class="btn primary big" [disabled]="!planDate()" (click)="step.set('check')">{{ 'common.next' | t }}</button>
              }
              @case ('check') {
                <app-readback [sentence]="planSentence()" [lines]="[]" [error]="error()" [busy]="busy()" (yes)="savePlan()" (no)="reset()" />
              }
            }
          }
        }
      }
    </main>
  `,
})
export class DeliverPage {
  private books = inject(BooksService);
  private session = inject(SessionService);
  private i18n = inject(I18n);
  readonly kg = kg;
  readonly weight = weight;
  readonly pesos = pesos;
  readonly date = date;
  readonly today = manilaDay();

  readonly mode = signal<Mode>('menu');
  readonly step = signal<string>('');
  readonly delivery = signal<Delivery | null>(null);
  readonly buyerId = signal<string | null>(null);
  readonly loadedKg = signal<number | null>(null);
  readonly trucking = signal<number | null>(null);
  readonly buyerKg = signal<number | null>(null);
  readonly buyerMoisture = signal<number | null>(null);
  readonly buyerPrice = signal<number | null>(null);
  readonly received = signal<number | null>(null);
  readonly planDate = signal(manilaDay(1));
  readonly error = signal('');
  readonly busy = signal(false);
  readonly savedText = signal('');

  readonly state = this.books.state;
  readonly buyers = computed(() => buyerItems(this.state()));
  readonly onHandG = computed(() => stockSummary(this.state()).onHandG);
  readonly loaded = computed(() => live(this.state().delivery).filter((d) => d.status === 'loaded'));
  readonly planned = computed(() => live(this.state().delivery).filter((d) => d.status === 'planned'));

  readonly backFn = () => {
    const flows: Record<Mode, string[]> = {
      menu: [],
      load: this.delivery() ? ['kg', 'trucking', 'check'] : ['buyer', 'kg', 'trucking', 'check'],
      slip: ['kg', 'moisture', 'price', 'received', 'check'],
      plan: ['buyer', 'date', 'check'],
    };
    const f = flows[this.mode()];
    const i = f.indexOf(this.step());
    if (i <= 0) this.reset();
    else this.step.set(f[i - 1]!);
  };

  nameOf(id: string) {
    return nameOf(this.state(), id);
  }

  reset() {
    this.mode.set('menu');
    this.step.set('');
    this.delivery.set(null);
    this.buyerId.set(null);
    this.loadedKg.set(null);
    this.trucking.set(null);
    this.buyerKg.set(null);
    this.buyerMoisture.set(null);
    this.buyerPrice.set(null);
    this.received.set(null);
    this.error.set('');
  }

  async addBuyer(name: string, next: string) {
    const r = await this.books.submit('add_buyer', { name });
    if (r.ok) {
      this.buyerId.set(r.id);
      this.step.set(next);
    }
  }

  // ---- load ----
  startLoad(d: Delivery | null) {
    this.delivery.set(d);
    this.buyerId.set(d?.buyerId ?? null);
    this.mode.set('load');
    this.step.set(d ? 'kg' : 'buyer');
  }

  readonly loadSentence = computed(() =>
    this.i18n.t('deliver.load_readback', { kg: kg(kgToG(this.loadedKg() ?? 0)), buyer: this.nameOf(this.buyerId() ?? '') }),
  );
  readonly loadLines = computed<ReadLine[]>(() => [
    { label: this.i18n.t('deliver.l_loaded'), value: kg(kgToG(this.loadedKg() ?? 0)), strong: true },
    { label: this.i18n.t('deliver.l_left'), value: kg(this.onHandG() - kgToG(this.loadedKg() ?? 0)) },
    { label: this.i18n.t('deliver.l_trucking'), value: pesos(Math.round((this.trucking() ?? 0) * 100)) },
    { label: this.i18n.t('common.entered_by'), value: this.session.me()?.name ?? '' },
  ]);
  readonly loadWarnings = computed(() => (kgToG(this.loadedKg() ?? 0) > this.onHandG() ? [this.i18n.t('deliver.more_than_stock')] : []));

  async saveLoad() {
    this.busy.set(true);
    const d = this.delivery();
    const payload: Record<string, unknown> = { loadedKg: this.loadedKg(), haulingCents: Math.round((this.trucking() ?? 0) * 100) };
    if (d) payload['deliveryId'] = d.id;
    else Object.assign(payload, { ticketNo: await this.session.nextTicket(), buyerId: this.buyerId() });
    const r = await this.books.submit('delivery_load', payload);
    this.finish(r, this.loadSentence());
  }

  // ---- buyer's slip ----
  startSlip(d: Delivery) {
    this.delivery.set(d);
    this.buyerId.set(d.buyerId);
    this.mode.set('slip');
    this.step.set('kg');
  }

  toPrice() {
    if (this.buyerMoisture() == null || this.buyerMoisture()! >= 14) return;
    if (this.buyerPrice() == null) {
      const last = sellPrice(this.state(), this.buyerId() ?? undefined);
      if (last) this.buyerPrice.set(last.centsPerKg / 100);
    }
    this.step.set('price');
  }

  toReceived() {
    if (!this.buyerPrice()) return;
    if (this.received() == null) this.received.set((this.slipCalc()?.expected ?? 0) / 100);
    this.step.set('received');
  }

  readonly slipCalc = computed(() => {
    const g = this.buyerKg();
    const m = this.buyerMoisture();
    const p = this.buyerPrice();
    if (g == null || m == null || p == null) return null;
    const grossG = kgToG(g);
    const tenths = pctToTenths(m);
    const ded = moistureDeduction(tenths);
    const netG = grossG - deductionGrams(grossG, ded.bp);
    const price = Math.round(p * 100);
    return { grossG, tenths, ded, netG, price, expected: amountFor(netG, price) };
  });

  readonly slipSentence = computed(() =>
    this.i18n.t('deliver.slip_readback', { buyer: this.nameOf(this.buyerId() ?? ''), amount: pesos(Math.round((this.received() ?? 0) * 100)) }),
  );
  readonly slipLines = computed<ReadLine[]>(() => {
    const c = this.slipCalc();
    const d = this.delivery();
    if (!c || !d) return [];
    const t = (k: Parameters<I18n['t']>[0]) => this.i18n.t(k);
    // Lines that add nothing are left out: no weight difference, no deduction, or paid exactly what the buyer's numbers say.
    const got = Math.round((this.received() ?? 0) * 100);
    const diffG = (d.loadedG ?? 0) - c.grossG;
    return [
      { label: t('deliver.l_loaded'), value: kg(d.loadedG ?? 0) },
      { label: t('deliver.l_buyer_kg'), value: kg(c.grossG) },
      ...(diffG ? [{ label: t('deliver.l_diff'), value: kg(diffG) }] : []),
      { label: t('deliver.l_moisture'), value: c.ded.bp ? `${pct(c.tenths)} → −${pct(c.ded.bp / 10)}` : pct(c.tenths) },
      ...(c.netG !== c.grossG ? [{ label: t('deliver.l_net'), value: kg(c.netG) }] : []),
      { label: t('deliver.l_price'), value: perKg(c.price) },
      ...(got !== c.expected ? [{ label: t('deliver.l_expected'), value: pesos(c.expected) }] : []),
      { label: t('deliver.l_received'), value: pesos(got), strong: true },
    ];
  });
  readonly slipWarnings = computed(() => {
    const c = this.slipCalc();
    const got = Math.round((this.received() ?? 0) * 100);
    const w: string[] = [];
    if (c && got !== c.expected) w.push(this.i18n.t('deliver.paid_differs', { diff: pesos(got - c.expected) }));
    if (c?.ded.provisional) w.push(this.i18n.t('buy.provisional'));
    return w;
  });

  async saveSlip() {
    this.busy.set(true);
    const r = await this.books.submit('delivery_settle', {
      deliveryId: this.delivery()!.id,
      buyerGrossKg: this.buyerKg(),
      buyerMoisturePct: this.buyerMoisture(),
      priceCentsPerKg: Math.round((this.buyerPrice() ?? 0) * 100),
      receivedCents: Math.round((this.received() ?? 0) * 100),
    });
    this.finish(r, this.slipSentence());
  }

  // ---- schedule ----
  readonly planSentence = computed(() => {
    const truckKg = setting(this.state(), 'truckload_kg');
    return this.i18n.t('deliver.plan_readback', {
      buyer: this.nameOf(this.buyerId() ?? ''),
      date: this.planDate() ? date(this.planDate()) : '',
      kg: truckKg ? kg(truckKg * 1000) : '—',
    });
  });

  async savePlan() {
    this.busy.set(true);
    const truckKg = setting(this.state(), 'truckload_kg');
    const r = await this.books.submit('delivery_plan', {
      ticketNo: await this.session.nextTicket(),
      buyerId: this.buyerId(),
      plannedDate: this.planDate(),
      ...(truckKg ? { targetKg: truckKg } : {}),
    });
    this.finish(r, this.planSentence());
  }

  private finish(r: { ok: true } | { ok: false; error: string }, text: string) {
    this.busy.set(false);
    if (!r.ok) {
      this.error.set(this.i18n.t(errorKey(r.error)));
      return;
    }
    this.savedText.set(`${this.i18n.t('common.saved')} ${text}`);
    this.step.set('done');
  }
}
