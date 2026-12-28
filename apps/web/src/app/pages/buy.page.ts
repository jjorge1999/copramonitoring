import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  acceptedRateAt,
  amountFor,
  buyPriceAt,
  deductionGrams,
  haulPay,
  kgToG,
  manilaDate,
  moistureDeduction,
  openAdvancesFor,
  pctToTenths,
} from '@copra/core';
import { BooksService } from '../core/books.service';
import { kg, perKg, pesos, pct } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { farmerItems, lastHauler, nameOf } from '../core/names';
import { SessionService } from '../core/session.service';
import { NumberInput, PickList, ReadBack, TopBar, errorKey, type ReadLine } from '../ui/ui';

type Step = 'farmer' | 'kg' | 'moisture' | 'hauler' | 'check' | 'done';

/**
 * Buy: pick the farmer, type the kilos and the moisture. Everything else
 * (price, deduction, net kilos, amount, advance taken off, cash to pay,
 * hauling pay) is filled in and shown on the read-back.
 */
@Component({
  selector: 'app-buy',
  imports: [TPipe, TopBar, PickList, NumberInput, ReadBack, RouterLink],
  template: `
    <app-top [title]="'buy.title' | t" [back]="step() === 'farmer' || step() === 'done' ? null : backFn" />
    <main class="page">
      @if (!price()) {
        <p class="warn">{{ 'buy.no_price' | t }}</p>
        <a class="btn primary big" routerLink="/price">{{ 'more.price' | t }}</a>
      } @else {
        <p class="hint">{{ 'buy.price_today' | t: { price: priceText() } }}</p>
        @switch (step()) {
          @case ('farmer') {
            <app-pick
              [label]="'buy.who' | t"
              [items]="farmers()"
              [selected]="farmerId()"
              [addLabel]="'buy.new_farmer' | t"
              (picked)="farmerId.set($event); step.set('kg')"
              (added)="addFarmer($event)"
            />
          }
          @case ('kg') {
            <app-number [label]="'buy.kg' | t" unit="kg" [(value)]="grossKg" (enter)="nextFromKg()" />
            <button type="button" class="btn primary big" [disabled]="!grossKg()" (click)="nextFromKg()">{{ 'common.next' | t }}</button>
          }
          @case ('moisture') {
            <app-number [label]="'buy.moisture' | t" unit="%" [(value)]="moisture" (enter)="nextFromMoisture()" />
            @if (reject()) {
              <p class="error">{{ 'buy.reject' | t }}</p>
            }
            <button type="button" class="btn primary big" [disabled]="moisture() == null || reject()" (click)="nextFromMoisture()">{{ 'common.next' | t }}</button>
          }
          @case ('hauler') {
            <app-pick
              [label]="'buy.hauler' | t"
              [items]="haulers()"
              [selected]="haulerId()"
              [allowNone]="true"
              [noneLabel]="'buy.hauler_none' | t"
              (picked)="haulerId.set($event); step.set('check')"
            />
          }
          @case ('check') {
            @if (changingAdvance()) {
              <app-number [label]="'buy.advance_change' | t: { max: pesos(calc()!.maxDeduct) }" unit="₱" [(value)]="advanceOverride" />
              <button type="button" class="btn primary big" (click)="changingAdvance.set(false)">{{ 'common.done' | t }}</button>
            } @else {
              <app-readback
                [sentence]="sentence()"
                [lines]="lines()"
                [warnings]="warnings()"
                [error]="error()"
                [busy]="busy()"
                (yes)="save()"
                (no)="step.set('farmer')"
              />
              @if (calc()!.maxDeduct > 0) {
                <button type="button" class="btn" (click)="changingAdvance.set(true)">{{ 'buy.advance_change_btn' | t }}</button>
              }
            }
          }
          @case ('done') {
            <p class="saved">{{ 'buy.saved' | t: { ticket: ticket() } }}</p>
            <a class="btn big" [routerLink]="['/receipt', 'purchase', savedId()]">{{ 'buy.print' | t }}</a>
            <button type="button" class="btn primary big" (click)="again()">{{ 'buy.again' | t }}</button>
            <a class="btn big" routerLink="/">{{ 'common.home' | t }}</a>
          }
        }
      }
    </main>
  `,
})
export class BuyPage {
  private books = inject(BooksService);
  private session = inject(SessionService);
  private i18n = inject(I18n);
  readonly pesos = pesos;

  readonly step = signal<Step>('farmer');
  readonly farmerId = signal<string | null>(null);
  readonly grossKg = signal<number | null>(null);
  readonly moisture = signal<number | null>(null);
  readonly haulerId = signal<string>('');
  readonly advanceOverride = signal<number | null>(null);
  readonly changingAdvance = signal(false);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly ticket = signal('');
  readonly savedId = signal('');

  readonly backFn = () => {
    const order: Step[] = ['farmer', 'kg', 'moisture', 'hauler', 'check'];
    let i = order.indexOf(this.step()) - 1;
    if (order[i] === 'hauler' && !this.haulers().length) i--;
    this.step.set(order[Math.max(0, i)]!);
  };

  readonly state = this.books.state;
  readonly price = computed(() => buyPriceAt(this.state(), new Date().toISOString()));
  readonly priceText = computed(() => (this.price() ? perKg(this.price()!.centsPerKg) : ''));
  readonly farmers = computed(() => farmerItems(this.state()));
  readonly haulers = computed(() =>
    this.state()
      .worker.filter((w) => w.kind === 'hauler')
      .map((w) => ({ w, rate: acceptedRateAt(this.state(), w.id) }))
      .filter((x) => x.rate)
      .map((x) => ({ id: x.w.id, label: x.w.name, sub: perKg(x.rate!.rateCents) })),
  );
  readonly reject = computed(() => this.moisture() != null && this.moisture()! >= 14);

  /** The same sums the server will do, shown before saving. */
  readonly calc = computed(() => {
    const g = this.grossKg();
    const m = this.moisture();
    const price = this.price();
    const farmer = this.farmerId();
    if (g == null || m == null || !price || !farmer) return null;
    const grossG = kgToG(g);
    const tenths = pctToTenths(m);
    const ded = moistureDeduction(tenths);
    const deductionG = deductionGrams(grossG, ded.bp);
    const netG = grossG - deductionG;
    const amount = amountFor(netG, price.centsPerKg);
    const now = new Date().toISOString();
    const owed = openAdvancesFor(this.state(), 'farmer', farmer, 'sales', now).reduce((s, b) => s + b.balanceCents, 0);
    const maxDeduct = Math.min(owed, amount);
    const override = this.advanceOverride();
    const deduct = override == null ? maxDeduct : Math.min(Math.round(override * 100), maxDeduct);
    const rate = this.haulerId() ? acceptedRateAt(this.state(), this.haulerId(), now) : null;
    return { grossG, tenths, ded, deductionG, netG, amount, maxDeduct, deduct, cash: amount - deduct, haul: rate ? haulPay(grossG, rate.rateCents) : 0 };
  });

  readonly sentence = computed(() => {
    const c = this.calc();
    if (!c) return '';
    return this.i18n.t('buy.readback', { farmer: nameOf(this.state(), this.farmerId()), kg: kg(c.grossG), cash: pesos(c.cash) });
  });

  readonly lines = computed<ReadLine[]>(() => {
    const c = this.calc();
    if (!c) return [];
    const t = (k: Parameters<I18n['t']>[0]) => this.i18n.t(k);
    const out: ReadLine[] = [
      { label: t('buy.l_gross'), value: kg(c.grossG) },
      { label: t('buy.l_moisture'), value: `${pct(c.tenths)} → −${pct(c.ded.bp / 10)} (${kg(c.deductionG)})` },
      { label: t('buy.l_net'), value: kg(c.netG) },
      { label: t('buy.l_price'), value: perKg(this.price()!.centsPerKg) },
      { label: t('buy.l_amount'), value: pesos(c.amount) },
    ];
    if (c.deduct > 0) out.push({ label: t('buy.l_advance'), value: `−${pesos(c.deduct)}` });
    out.push({ label: t('buy.l_cash'), value: pesos(c.cash), strong: true });
    if (this.haulerId()) out.push({ label: this.i18n.t('buy.l_haul', { name: nameOf(this.state(), this.haulerId()) }), value: pesos(c.haul) });
    out.push({ label: t('common.date'), value: new Date().toLocaleString('en-PH', { timeZone: 'Asia/Manila' }) });
    out.push({ label: t('common.entered_by'), value: this.session.me()?.name ?? '' });
    return out;
  });

  readonly warnings = computed(() => {
    const c = this.calc();
    const w: string[] = [];
    if (c?.ded.provisional) w.push(this.i18n.t('buy.provisional'));
    if (c?.ded.belowTable) w.push(this.i18n.t('buy.below_table'));
    return w;
  });

  async addFarmer(name: string) {
    const r = await this.books.submit('add_farmer', { name });
    if (r.ok) {
      this.farmerId.set(r.id);
      this.step.set('kg');
    }
  }

  nextFromKg() {
    if (this.grossKg()) this.step.set('moisture');
  }

  nextFromMoisture() {
    if (this.moisture() == null || this.reject()) return;
    if (this.haulers().length) {
      // Pre-select the hauler from this phone's last trip today.
      const last = lastHauler(this.state(), this.session.me()!.id, manilaDate(new Date().toISOString()));
      if (!this.haulerId() && last) this.haulerId.set(last);
      this.step.set('hauler');
    } else {
      this.step.set('check');
    }
  }

  async save() {
    const c = this.calc();
    if (!c || this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    const ticketNo = await this.session.nextTicket();
    const r = await this.books.submit('purchase', {
      ticketNo,
      farmerId: this.farmerId(),
      grossKg: this.grossKg(),
      moisturePct: this.moisture(),
      priceCentsPerKg: this.price()!.centsPerKg,
      advanceDeductCents: c.deduct,
      ...(this.haulerId() ? { haulerId: this.haulerId() } : {}),
    });
    this.busy.set(false);
    if (!r.ok) {
      this.error.set(this.i18n.t(errorKey(r.error)));
      return;
    }
    this.ticket.set(ticketNo);
    this.savedId.set(r.id);
    this.step.set('done');
  }

  again() {
    this.farmerId.set(null);
    this.grossKg.set(null);
    this.moisture.set(null);
    this.advanceOverride.set(null);
    this.step.set('farmer');
  }
}
