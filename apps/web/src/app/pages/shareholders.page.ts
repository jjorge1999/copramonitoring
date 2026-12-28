import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { currentSharePlan, shareholderBalances, type ShareKind } from '@copra/core';
import { BooksService } from '../core/books.service';
import { pesos } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { NumberInput, ReadBack, TopBar, errorKey, type ReadLine } from '../ui/ui';

interface EditLine {
  id: string;
  name: string;
  kind: ShareKind | 'none';
  value: number | null;
}

/**
 * Owners only: who gets a share of each truck's profit, what each is owed, and
 * a Paid out button. Shares are changed as a whole, with a read-back; a change
 * counts from now on and never changes trucks already settled.
 */
@Component({
  selector: 'app-shareholders',
  imports: [TPipe, TopBar, NumberInput, ReadBack, RouterLink],
  template: `
    <app-top [title]="'sh.title' | t" [back]="step() !== 'list' ? backFn : null" />
    <main class="page">
      @switch (step()) {
        @case ('list') {
          <p class="hint">{{ 'sh.how' | t }}</p>
          @if (!rows().length) {
            <p class="hint">{{ 'sh.none_yet' | t }}</p>
          } @else if (!hasPlan()) {
            <p class="warn">{{ 'sh.no_plan' | t }}</p>
          }
          @if (rows().length) {
            <ul class="rows">
              @for (r of rows(); track r.id) {
                <li>
                  <div class="row-main">
                    <span>{{ r.name }}</span>
                    <strong>{{ pesos(r.owedCents) }}</strong>
                  </div>
                  <small>{{ r.share }} · {{ 'sh.earned_paid' | t: { earned: pesos(r.earnedCents), paid: pesos(r.paidCents) } }}</small>
                  @if (r.owedCents > 0) {
                    <a class="btn small" [routerLink]="['/shareholders/pay', r.id]">{{ 'sh.pay_btn' | t }}</a>
                  }
                </li>
              }
            </ul>
          }
          @if (rows().length) {
            <button type="button" class="btn primary big" (click)="startEdit()">{{ 'sh.change' | t }}</button>
          }
          @if (adding()) {
            <label class="q">
              <span class="q-text">{{ 'sh.name' | t }}</span>
              <input class="search" [value]="newName()" (input)="newName.set($any($event.target).value)" (keydown.enter)="addPerson()" />
            </label>
            @if (error()) {
              <p class="error">{{ error() }}</p>
            }
            <button type="button" class="btn primary big" [disabled]="!newName().trim() || busy()" (click)="addPerson()">{{ 'sh.save_name' | t }}</button>
            <button type="button" class="btn big" (click)="adding.set(false)">{{ 'del.stop' | t }}</button>
          } @else {
            <button type="button" class="btn big" (click)="adding.set(true); error.set('')">{{ 'sh.add' | t }}</button>
          }
        }
        @case ('edit') {
          <p class="hint">{{ 'sh.how' | t }}</p>
          @for (l of edit(); track l.id; let i = $index) {
            <div class="share-edit">
              <p class="q-text">{{ l.name }}</p>
              <div class="segmented">
                <button type="button" class="seg" [class.on]="l.kind === 'percent'" (click)="setKind(i, 'percent')">{{ 'sh.k_percent' | t }}</button>
                <button type="button" class="seg" [class.on]="l.kind === 'fixed'" (click)="setKind(i, 'fixed')">{{ 'sh.k_fixed' | t }}</button>
                <button type="button" class="seg" [class.on]="l.kind === 'none'" (click)="setKind(i, 'none')">{{ 'sh.k_none' | t }}</button>
              </div>
              @if (l.kind === 'percent') {
                <app-number [label]="'sh.pct_label' | t: { name: l.name }" unit="%" [value]="l.value" (valueChange)="setValue(i, $event)" />
              } @else if (l.kind === 'fixed') {
                <app-number [label]="'sh.fixed_label' | t: { name: l.name }" unit="₱" [value]="l.value" (valueChange)="setValue(i, $event)" />
              }
            </div>
          }
          @if (problem()) {
            <p class="error">{{ problem() }}</p>
          }
          <button type="button" class="btn primary big" [disabled]="!ready()" (click)="step.set('check')">{{ 'common.next' | t }}</button>
        }
        @case ('check') {
          <app-readback [sentence]="'sh.readback' | t" [lines]="planLines()" [warnings]="[pastNote()]" [error]="error()" [busy]="busy()" (yes)="savePlan()" (no)="step.set('edit')" />
        }
      }
    </main>
  `,
})
export class ShareholdersPage {
  private books = inject(BooksService);
  private i18n = inject(I18n);
  readonly pesos = pesos;
  readonly step = signal<'list' | 'edit' | 'check'>('list');
  readonly error = signal('');
  readonly busy = signal(false);
  readonly adding = signal(false);
  readonly newName = signal('');
  readonly edit = signal<EditLine[]>([]);

  readonly backFn = () => {
    this.error.set('');
    this.step.set(this.step() === 'check' ? 'edit' : 'list');
  };

  readonly hasPlan = computed(() => !!currentSharePlan(this.books.state()));

  readonly rows = computed(() => {
    const s = this.books.state();
    const bal = new Map(shareholderBalances(s).map((b) => [b.shareholderId, b]));
    return s.shareholder
      .map((h) => {
        const b = bal.get(h.id)!;
        const c = b.current;
        const share = !c
          ? this.i18n.t('sh.no_share')
          : c.kind === 'fixed'
            ? this.i18n.t('sh.fixed_line', { amount: pesos(c.fixedCents ?? 0) })
            : this.i18n.t('sh.percent_line', { pct: pct(c.percentBp ?? 0) });
        return { ...b, id: h.id, name: h.name, share, current: c };
      })
      .sort((a, b) => (b.current ? 1 : 0) - (a.current ? 1 : 0) || a.name.localeCompare(b.name));
  });

  async addPerson() {
    const name = this.newName().trim();
    if (!name || this.busy()) return;
    this.busy.set(true);
    const r = await this.books.submit('add_shareholder', { name });
    this.busy.set(false);
    if (!r.ok) this.error.set(this.i18n.t(errorKey(r.error)));
    else {
      this.newName.set('');
      this.adding.set(false);
      this.error.set('');
    }
  }

  startEdit() {
    this.edit.set(
      this.rows().map((r) => ({
        id: r.id,
        name: r.name,
        kind: r.current?.kind ?? 'none',
        value: r.current ? (r.current.kind === 'fixed' ? (r.current.fixedCents ?? 0) / 100 : (r.current.percentBp ?? 0) / 100) : null,
      })),
    );
    this.error.set('');
    this.step.set('edit');
  }

  setKind(i: number, kind: EditLine['kind']) {
    this.edit.update((ls) => ls.map((l, j) => (j === i ? { ...l, kind, value: l.kind === kind ? l.value : null } : l)));
  }

  setValue(i: number, value: number | null) {
    this.edit.update((ls) => ls.map((l, j) => (j === i ? { ...l, value } : l)));
  }

  /** Lines to save: everyone with a share and an amount. */
  private readonly chosen = computed(() => this.edit().filter((l) => l.kind !== 'none'));
  private readonly bpTotal = computed(() => this.chosen().filter((l) => l.kind === 'percent').reduce((s, l) => s + Math.round((l.value ?? 0) * 100), 0));

  readonly problem = computed(() => {
    const c = this.chosen();
    if (!c.length) return this.i18n.t('sh.need_one');
    if (c.some((l) => !l.value || l.value <= 0)) return '';
    const bp = this.bpTotal();
    if (bp !== 0 && bp !== 10000) return this.i18n.t('sh.pct_total', { pct: pct(bp) });
    return '';
  });
  /** Next waits until every chosen share has an amount. */
  readonly ready = computed(() => !this.problem() && this.chosen().every((l) => l.value && l.value > 0));

  readonly planLines = computed<ReadLine[]>(() => {
    const c = this.chosen();
    return [
      ...c.filter((l) => l.kind === 'fixed').map((l) => ({ label: l.name, value: this.i18n.t('sh.rb_fixed', { amount: pesos(Math.round((l.value ?? 0) * 100)) }) })),
      ...c.filter((l) => l.kind === 'percent').map((l) => ({ label: l.name, value: this.i18n.t('sh.rb_percent', { pct: pct(Math.round((l.value ?? 0) * 100)) }) })),
    ];
  });
  readonly pastNote = computed(() => this.i18n.t('sh.rb_past'));

  async savePlan() {
    const lines = this.chosen().map((l) =>
      l.kind === 'fixed'
        ? { shareholderId: l.id, kind: 'fixed', fixedCents: Math.round((l.value ?? 0) * 100) }
        : { shareholderId: l.id, kind: 'percent', percentBp: Math.round((l.value ?? 0) * 100) },
    );
    this.busy.set(true);
    const r = await this.books.submit('set_shares', { lines });
    this.busy.set(false);
    if (!r.ok) this.error.set(this.i18n.t(errorKey(r.error)));
    else this.step.set('list');
  }
}

/** 2500 → "25", 3333 → "33.33". */
export function pct(bp: number): string {
  return (bp / 100).toLocaleString('en-PH', { maximumFractionDigits: 2 });
}
