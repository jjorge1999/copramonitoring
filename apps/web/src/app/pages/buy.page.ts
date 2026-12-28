import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  acceptedRateAt,
  amountFor,
  deductionGrams,
  haulPay,
  kgToG,
  manilaDate,
  moistureDeduction,
  openAdvancesFor,
  pctToTenths,
  priceFor,
  usualMode,
  type PurchaseMode,
} from '@copra/core';
import { BooksService } from '../core/books.service';
import { kg, perKg, pesos, pct } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { farmerItems, lastHauler, nameOf } from '../core/names';
import { SessionService } from '../core/session.service';
import { NumberInput, PickList, ReadBack, TopBar, errorKey, type ReadLine } from '../ui/ui';

type Step = 'farmer' | 'mode' | 'kg' | 'moisture' | 'price' | 'hauler' | 'check' | 'done';

/**
 * Buy: pick the farmer, tap Pickup or Delivered, type the kilos and the
 * moisture. The farmer's own price for that way of buying is filled in (asked
 * once if there is none yet) and can be changed on the read-back; a changed
 * price is remembered for that farmer. Deduction, net kilos, amount, advance
 * taken off, cash to pay and hauling pay (pickups only) are worked out.
 */
@Component({
  selector: 'app-buy',
  imports: [TPipe, TopBar, PickList, NumberInput, ReadBack, RouterLink],
  template: `
    <app-top [title]="'buy.title' | t" [back]="step() === 'farmer' || step() === 'done' ? null : backFn" />
    <main class="page">
      @if (farmerId() && step() !== 'farmer' && step() !== 'done') {
        <p class="hint">{{ farmerName() }} · {{ modeLabel() }}</p>
      }
      @switch (step()) {
        @case ('farmer') {
          <app-pick
            [label]="'buy.who' | t"
            [items]="farmers()"
            [selected]="farmerId()"
            [addLabel]="'buy.new_farmer' | t"
            (picked)="pickFarmer($event)"
            (added)="addFarmer($event)"
          />
        }
        @case ('mode') {
          <p class="q-text">{{ 'buy.mode_q' | t }}</p>
          <button type="button" class="pick" [class.on]="mode() === 'delivered'" (click)="pickMode('delivered')">
            <span>{{ 'buy.delivered' | t }}</span>
            <small>{{ priceText('delivered') }}</small>
          </button>
          <button type="button" class="pick" [class.on]="mode() === 'pickup'" (click)="pickMode('pickup')">
            <span>{{ 'buy.pickup' | t }}</span>
            <small>{{ priceText('pickup') }}</small>
          </button>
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
        @case ('price') {
          <app-number [label]="priceQuestion()" unit="₱/kg" [hint]="'buy.price_once' | t: { name: farmerName() }" [(value)]="priceTyped" (enter)="savePriceTyped()" />
          <button type="button" class="btn primary big" [disabled]="!priceTyped()" (click)="savePriceTyped()">{{ 'common.next' | t }}</button>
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
          } @else if (changingPrice()) {
            <app-number [label]="priceQuestion()" unit="₱/kg" [hint]="'buy.price_remember' | t" [(value)]="priceTyped" />
            <button type="button" class="btn primary big" [disabled]="!priceTyped()" (click)="applyPriceChange()">{{ 'common.done' | t }}</button>
          } @else {
            <app-readback
              [sentence]="sentence()"
              [lines]="lines()"
              [warnings]="warnings()"
              [error]="error()"
              [busy]="busy()"
              (yes)="save()"
              (no)="again()"
            />
            <button type="button" class="btn" (click)="startPriceChange()">{{ 'buy.price_change_btn' | t }}</button>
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
  readonly mode = signal<PurchaseMode>('delivered');
  readonly grossKg = signal<number | null>(null);
  readonly moisture = signal<number | null>(null);
  readonly haulerId = signal<string>('');
  /** A price typed on this screen (asked once, or changed on the read-back); it becomes the farmer's price. */
  readonly priceOverride = signal<number | null>(null);
  readonly priceTyped = signal<number | null>(null);
  readonly changingPrice = signal(false);
  readonly advanceOverride = signal<number | null>(null);
  readonly changingAdvance = signal(false);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly ticket = signal('');
  readonly savedId = signal('');

  readonly state = this.books.state;

  readonly backFn = () => {
    const order: Step[] = ['farmer', 'mode', 'kg', 'moisture', 'price', 'hauler', 'check'];
    let i = order.indexOf(this.step()) - 1;
    while (i > 0 && ((order[i] === 'hauler' && !this.needsHauler()) || (order[i] === 'price' && this.recordPrice() && this.priceOverride() == null))) i--;
    this.changingPrice.set(false);
    this.changingAdvance.set(false);
    this.step.set(order[Math.max(0, i)]!);
  };

  readonly farmers = computed(() => farmerItems(this.state()));
  readonly farmerName = computed(() => nameOf(this.state(), this.farmerId()));
  readonly modeLabel = computed(() => this.i18n.t(this.mode() === 'pickup' ? 'buy.pickup' : 'buy.delivered'));
  readonly haulers = computed(() =>
    this.state()
      .worker.filter((w) => w.kind === 'hauler' && !w.removedAt)
      .map((w) => ({ w, rate: acceptedRateAt(this.state(), w.id) }))
      .filter((x) => x.rate)
      .map((x) => ({ id: x.w.id, label: x.w.name, sub: perKg(x.rate!.rateCents) })),
  );
  readonly needsHauler = computed(() => this.mode() === 'pickup' && this.haulers().length > 0);
  readonly reject = computed(() => this.moisture() != null && this.moisture()! >= 14);

  /** The price on record for this farmer and way of buying (null: ask once). */
  readonly recordPrice = computed(() => {
    const f = this.farmerId();
    return f ? priceFor(this.state(), f, this.mode(), new Date().toISOString()) : null;
  });
  readonly priceCents = computed(() => (this.priceOverride() != null ? Math.round(this.priceOverride()! * 100) : (this.recordPrice()?.centsPerKg ?? null)));

  priceText(mode: PurchaseMode): string {
    const f = this.farmerId();
    const p = f ? priceFor(this.state(), f, mode, new Date().toISOString()) : null;
    return p ? perKg(p.centsPerKg) : this.i18n.t('buy.no_price_yet');
  }

  readonly priceQuestion = computed(() =>
    this.i18n.t(this.mode() === 'pickup' ? 'buy.price_q_pickup' : 'buy.price_q_delivered', { name: this.farmerName() }),
  );

  /** The same sums the server will do, shown before saving. */
  readonly calc = computed(() => {
    const g = this.grossKg();
    const m = this.moisture();
    const price = this.priceCents();
    const farmer = this.farmerId();
    if (g == null || m == null || price == null || !farmer) return null;
    const grossG = kgToG(g);
    const tenths = pctToTenths(m);
    const ded = moistureDeduction(tenths);
    const deductionG = deductionGrams(grossG, ded.bp);
    const netG = grossG - deductionG;
    const amount = amountFor(netG, price);
    const now = new Date().toISOString();
    const owed = openAdvancesFor(this.state(), 'farmer', farmer, 'sales', now).reduce((s, b) => s + b.balanceCents, 0);
    const maxDeduct = Math.min(owed, amount);
    const override = this.advanceOverride();
    const deduct = override == null ? maxDeduct : Math.min(Math.round(override * 100), maxDeduct);
    const hauler = this.mode() === 'pickup' ? this.haulerId() : '';
    const rate = hauler ? acceptedRateAt(this.state(), hauler, now) : null;
    return { grossG, tenths, ded, deductionG, netG, price, amount, maxDeduct, deduct, cash: amount - deduct, haul: rate ? haulPay(grossG, rate.rateCents) : 0 };
  });

  readonly sentence = computed(() => {
    const c = this.calc();
    if (!c) return '';
    return this.i18n.t('buy.readback', { farmer: this.farmerName(), kg: kg(c.grossG), cash: pesos(c.cash) });
  });

  readonly lines = computed<ReadLine[]>(() => {
    const c = this.calc();
    if (!c) return [];
    const t = (k: Parameters<I18n['t']>[0], p?: Record<string, string | number>) => this.i18n.t(k, p);
    const priceSource =
      this.priceOverride() != null ? t('buy.price_new') : this.recordPrice()?.source === 'farmer' ? t('buy.price_own', { name: this.farmerName() }) : t('buy.price_default');
    // Only what can differ: the way it came is already above, and a line that
    // repeats the one after it (no deduction, nothing taken for an advance) is left out.
    const out: ReadLine[] = [
      { label: t('buy.l_gross'), value: kg(c.grossG) },
      { label: t('buy.l_moisture'), value: c.deductionG ? `${pct(c.tenths)} → −${pct(c.ded.bp / 10)} (${kg(c.deductionG)})` : pct(c.tenths) },
      ...(c.deductionG ? [{ label: t('buy.l_net'), value: kg(c.netG) }] : []),
      { label: t('buy.l_price'), value: `${perKg(c.price)} (${priceSource})` },
      ...(c.deduct > 0 ? [{ label: t('buy.l_amount'), value: pesos(c.amount) }] : []),
    ];
    if (c.deduct > 0) out.push({ label: t('buy.l_advance'), value: `−${pesos(c.deduct)}` });
    out.push({ label: t('buy.l_cash'), value: pesos(c.cash), strong: true });
    if (this.mode() === 'pickup' && this.haulerId()) out.push({ label: t('buy.l_haul', { name: nameOf(this.state(), this.haulerId()) }), value: pesos(c.haul) });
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

  pickFarmer(id: string) {
    this.farmerId.set(id);
    // Pre-select how this farmer usually sells.
    this.mode.set(usualMode(this.state(), id));
    this.priceOverride.set(null);
    this.step.set('mode');
  }

  async addFarmer(name: string) {
    const r = await this.books.submit('add_farmer', { name });
    if (r.ok) this.pickFarmer(r.id);
  }

  pickMode(mode: PurchaseMode) {
    this.mode.set(mode);
    this.priceOverride.set(null);
    this.step.set('kg');
  }

  nextFromKg() {
    if (this.grossKg()) this.step.set('moisture');
  }

  nextFromMoisture() {
    if (this.moisture() == null || this.reject()) return;
    if (this.priceCents() == null) {
      this.priceTyped.set(null);
      this.step.set('price');
    } else this.afterPrice();
  }

  savePriceTyped() {
    if (!this.priceTyped()) return;
    this.priceOverride.set(this.priceTyped());
    this.afterPrice();
  }

  private afterPrice() {
    if (this.needsHauler()) {
      // Pre-select the hauler from this phone's last trip today.
      const last = lastHauler(this.state(), this.session.me()!.id, manilaDate(new Date().toISOString()));
      if (!this.haulerId() && last) this.haulerId.set(last);
      this.step.set('hauler');
    } else {
      this.step.set('check');
    }
  }

  startPriceChange() {
    this.priceTyped.set((this.priceCents() ?? 0) / 100 || null);
    this.changingPrice.set(true);
  }

  applyPriceChange() {
    if (!this.priceTyped()) return;
    this.priceOverride.set(this.priceTyped());
    this.changingPrice.set(false);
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
      mode: this.mode(),
      grossKg: this.grossKg(),
      moisturePct: this.moisture(),
      priceCentsPerKg: c.price,
      advanceDeductCents: c.deduct,
      ...(this.priceOverride() != null ? { setFarmerPrice: true } : {}),
      ...(this.mode() === 'pickup' && this.haulerId() ? { haulerId: this.haulerId() } : {}),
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
    this.priceOverride.set(null);
    this.advanceOverride.set(null);
    this.changingPrice.set(false);
    this.step.set('farmer');
  }
}
