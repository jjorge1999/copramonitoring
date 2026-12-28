import { Component, computed, inject, signal } from '@angular/core';
import { countResult, dryingResult, kgToG, live, pctToTenths, stockSummary, weightAfterMoistureChange, type DryingBatch } from '@copra/core';
import { BooksService } from '../core/books.service';
import { dateTime, kg, pct, weight } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { nameOf } from '../core/names';
import { SessionService } from '../core/session.service';
import { NumberInput, ReadBack, TopBar, errorKey, type ReadLine } from '../ui/ui';

type Mode = 'list' | 'start_kg' | 'start_moisture' | 'start_readback' | 'done_kg' | 'done_moisture' | 'done_readback' | 'count_kg' | 'count_readback';

/**
 * The bodega: copra on hand, drying batches and physical counts.
 * Drying: kilos in (moisture filled in from the bodega average), later kilos
 * out and the moisture now. The app shows what drying explains and what it
 * does not. Counting: one number. Owners decide whether to use a count.
 */
@Component({
  selector: 'app-bodega',
  imports: [TPipe, TopBar, NumberInput, ReadBack],
  template: `
    <app-top [title]="'more.bodega' | t" [back]="mode() === 'list' ? null : backFn" />
    <main class="page">
      @switch (mode()) {
        @case ('list') {
          <p class="sentence">{{ 'bod.on_hand' | t: { kg: weight(stock().onHandG), moisture: pct(stock().avgMoistureTenths) } }}</p>

          @if (active().length) {
            <h2>{{ 'bod.drying_now' | t }}</h2>
            @for (b of active(); track b.id) {
              <section class="card">
                <p>{{ 'bod.batch_line' | t: { kg: kg(b.inG), moisture: pct(b.inMoistureTenths), time: dateTime(b.startedAt) } }}</p>
                <button type="button" class="btn primary big" (click)="startDone(b)">{{ 'bod.done_btn' | t }}</button>
              </section>
            }
          }
          <button type="button" class="btn big" (click)="startDrying()">{{ 'bod.start_btn' | t }}</button>
          <button type="button" class="btn primary big" (click)="startCount()">{{ 'bod.count_btn' | t }}</button>

          <h2>{{ 'bod.counts' | t }}</h2>
          <p class="hint">{{ 'bod.use_hint' | t }}</p>
          <ul class="rows">
            @for (c of counts(); track c.count.id) {
              <li [class.voided]="c.count.voidedAt">
                <div class="row-main">
                  <span>{{ dateTime(c.count.countedAt) }} · {{ name(c.count.createdBy) }}</span>
                  <strong>{{ kg(c.count.countedG) }}</strong>
                </div>
                <small>{{ 'bod.count_line' | t: { kg: kg(c.count.countedG), records: kg(c.count.systemG), diff: signedKg(c.diffG) } }}</small>
                @if (c.count.acceptedAt) {
                  <small>{{ 'bod.used' | t: { name: name(c.count.acceptedBy) } }}</small>
                } @else if (session.isOwner() && !c.count.voidedAt && c.diffG !== 0) {
                  <button type="button" class="btn small" [disabled]="busy()" (click)="useCount(c.count.id)">{{ 'bod.use_count' | t }}</button>
                }
              </li>
            } @empty {
              <li>{{ 'list.empty' | t }}</li>
            }
          </ul>

          <h2>{{ 'bod.batches' | t }}</h2>
          <ul class="rows">
            @for (r of doneBatches(); track r.batch.id) {
              <li [class.voided]="r.batch.voidedAt">
                <div class="row-main">
                  <span>{{ dateTime(r.batch.doneAt!) }}</span>
                  <strong>−{{ kg(r.lostG ?? 0) }}</strong>
                </div>
                <small>{{ 'bod.batch_done_line' | t: { inkg: kg(r.batch.inG), outkg: kg(r.batch.outG ?? 0), unexplained: kg(r.unexplainedG ?? 0) } }}</small>
              </li>
            } @empty {
              <li>{{ 'list.empty' | t }}</li>
            }
          </ul>
          @if (error()) {
            <p class="error">{{ error() }}</p>
          }
        }

        @case ('start_kg') {
          <app-number [label]="'bod.in_kg' | t" unit="kg" [(value)]="kgIn" (enter)="kgIn() && go('start_moisture')" />
          <button type="button" class="btn primary big" [disabled]="!kgIn()" (click)="go('start_moisture')">{{ 'common.next' | t }}</button>
        }
        @case ('start_moisture') {
          <app-number [label]="'bod.in_moisture' | t" unit="%" [(value)]="moisture" (enter)="moisture() != null && go('start_readback')" />
          <button type="button" class="btn primary big" [disabled]="moisture() == null" (click)="go('start_readback')">{{ 'common.next' | t }}</button>
        }
        @case ('start_readback') {
          <app-readback
            [sentence]="'bod.start_readback' | t: { kg: kg(kgToG(kgIn() ?? 0)), moisture: pct(pctToTenths(moisture() ?? 0)) }"
            [warnings]="kgToG(kgIn() ?? 0) > stock().onHandG ? [('deliver.more_than_stock' | t)] : []"
            [error]="error()"
            [busy]="busy()"
            (yes)="saveStart()"
            (no)="go('list')"
          />
        }

        @case ('done_kg') {
          <app-number [label]="'bod.out_kg' | t" unit="kg" [(value)]="kgOut" (enter)="kgOut() && go('done_moisture')" />
          <button type="button" class="btn primary big" [disabled]="!kgOut()" (click)="go('done_moisture')">{{ 'common.next' | t }}</button>
        }
        @case ('done_moisture') {
          <app-number [label]="'bod.out_moisture' | t" unit="%" [(value)]="moisture" (enter)="moisture() != null && go('done_readback')" />
          <button type="button" class="btn primary big" [disabled]="moisture() == null" (click)="go('done_readback')">{{ 'common.next' | t }}</button>
        }
        @case ('done_readback') {
          <app-readback [sentence]="doneSentence()" [lines]="doneLines()" [error]="error()" [busy]="busy()" (yes)="saveDone()" (no)="go('list')" />
        }

        @case ('count_kg') {
          <app-number [label]="'bod.count_kg' | t" unit="kg" [(value)]="kgCount" (enter)="kgCount() != null && go('count_readback')" />
          <button type="button" class="btn primary big" [disabled]="kgCount() == null" (click)="go('count_readback')">{{ 'common.next' | t }}</button>
        }
        @case ('count_readback') {
          <app-readback
            [sentence]="'bod.count_readback' | t: { kg: kg(kgToG(kgCount() ?? 0)), records: kg(stock().onHandG) }"
            [lines]="[{ label: ('bod.l_diff' | t), value: signedKg(kgToG(kgCount() ?? 0) - stock().onHandG), strong: true }]"
            [error]="error()"
            [busy]="busy()"
            (yes)="saveCount()"
            (no)="go('list')"
          />
        }
      }
    </main>
  `,
})
export class BodegaPage {
  private books = inject(BooksService);
  readonly session = inject(SessionService);
  private i18n = inject(I18n);
  readonly kg = kg;
  readonly weight = weight;
  readonly pct = pct;
  readonly dateTime = dateTime;
  readonly kgToG = kgToG;
  readonly pctToTenths = pctToTenths;

  readonly mode = signal<Mode>('list');
  readonly kgIn = signal<number | null>(null);
  readonly kgOut = signal<number | null>(null);
  readonly kgCount = signal<number | null>(null);
  readonly moisture = signal<number | null>(null);
  readonly batch = signal<DryingBatch | null>(null);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly backFn = () => this.go('list');

  readonly stock = computed(() => stockSummary(this.books.state()));
  readonly active = computed(() => live(this.books.state().drying).filter((b) => !b.doneAt));
  readonly doneBatches = computed(() =>
    this.books
      .state()
      .drying.filter((b) => b.doneAt)
      .sort((a, b) => b.doneAt!.localeCompare(a.doneAt!))
      .map(dryingResult),
  );
  readonly counts = computed(() => [...this.books.state().stock_count].sort((a, b) => b.countedAt.localeCompare(a.countedAt)).map(countResult));

  name(id: string | null) {
    return nameOf(this.books.state(), id);
  }

  signedKg(g: number): string {
    return g > 0 ? `+${kg(g)}` : g < 0 ? `−${kg(-g)}` : kg(0);
  }

  go(mode: Mode) {
    this.error.set('');
    this.mode.set(mode);
  }

  startDrying() {
    this.kgIn.set(null);
    this.moisture.set(this.stock().avgMoistureTenths ? this.stock().avgMoistureTenths / 10 : null);
    this.go('start_kg');
  }

  async saveStart() {
    this.busy.set(true);
    const r = await this.books.submit('drying_start', { inKg: this.kgIn(), moisturePct: this.moisture() });
    this.busy.set(false);
    if (!r.ok) return this.error.set(this.i18n.t(errorKey(r.error)));
    this.go('list');
  }

  startDone(b: DryingBatch) {
    this.batch.set(b);
    this.kgOut.set(null);
    this.moisture.set(6);
    this.go('done_kg');
  }

  readonly doneSentence = computed(() => {
    const b = this.batch();
    return b ? this.i18n.t('bod.done_readback', { inkg: kg(b.inG), outkg: kg(kgToG(this.kgOut() ?? 0)) }) : '';
  });

  readonly doneLines = computed<ReadLine[]>(() => {
    const b = this.batch();
    if (!b) return [];
    const outG = kgToG(this.kgOut() ?? 0);
    const expected = weightAfterMoistureChange(b.inG, b.inMoistureTenths, pctToTenths(this.moisture() ?? 0));
    return [
      { label: this.i18n.t('bod.l_lost'), value: kg(b.inG - outG) },
      { label: this.i18n.t('bod.l_expected'), value: kg(expected) },
      { label: this.i18n.t('bod.l_unexplained'), value: this.signedKg(expected - outG), strong: true },
    ];
  });

  async saveDone() {
    this.busy.set(true);
    const r = await this.books.submit('drying_done', { batchId: this.batch()!.id, outKg: this.kgOut(), moisturePct: this.moisture() });
    this.busy.set(false);
    if (!r.ok) return this.error.set(this.i18n.t(errorKey(r.error)));
    this.go('list');
  }

  startCount() {
    this.kgCount.set(null);
    this.go('count_kg');
  }

  async saveCount() {
    this.busy.set(true);
    const r = await this.books.submit('stock_count', { countedKg: this.kgCount() });
    this.busy.set(false);
    if (!r.ok) return this.error.set(this.i18n.t(errorKey(r.error)));
    this.go('list');
  }

  async useCount(countId: string) {
    this.busy.set(true);
    const r = await this.books.submit('stock_count_accept', { countId });
    this.busy.set(false);
    this.error.set(r.ok ? '' : this.i18n.t(errorKey(r.error)));
  }
}
