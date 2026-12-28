import { Component, computed, inject, signal } from '@angular/core';
import { setting, type SettingKey } from '@copra/core';
import { newPinHash, pinTooEasy } from '../core/pin';
import { BooksService } from '../core/books.service';
import { dateTime, parseNumber } from '../core/format';
import { BUILT_AT } from '../core/build-info';
import { UpdatesService } from '../core/updates.service';
import type { Key } from '../core/dict';
import { I18n, LANGS, TPipe } from '../core/i18n';
import { LOCK_AFTER, SessionService, type LockAfter } from '../core/session.service';
import { TopBar, errorKey } from '../ui/ui';
import { PinPad } from './lock.page';

interface Field {
  key: SettingKey;
  label: Key;
  /** Stored value ÷ factor is what people type (pesos from centavos). */
  factor: number;
  unit: string;
}

@Component({
  selector: 'app-settings',
  imports: [TPipe, TopBar, PinPad],
  template: `
    <app-top [title]="'more.settings' | t" />
    <main class="page">
      <p class="q-text">{{ 'settings.language' | t }}</p>
      <div class="langs">
        @for (l of langs; track l.id) {
          <button type="button" class="chip" [class.on]="i18n.lang() === l.id" (click)="i18n.setLang(l.id)">{{ l.label }}</button>
        }
      </div>

      @if (session.isOwner()) {
        @for (f of fields; track f.key) {
          <label class="q">
            <span class="q-text">{{ f.label | t }}</span>
            <span class="num-row">
              <input class="num small" type="text" inputmode="decimal" [value]="current(f)" (change)="save(f, $any($event.target).value)" />
              <span class="unit">{{ f.unit }}</span>
            </span>
          </label>
        }
        <p class="q-text">{{ 'settings.pay_week' | t }}</p>
        <div class="langs">
          @for (d of weekDays; track d) {
            <button type="button" class="chip" [class.on]="payWeekStart() === d" (click)="saveWeekStart(d)">{{ dayKey(d) | t }}</button>
          }
        </div>
        @if (saved()) {
          <p class="saved">{{ 'common.saved' | t }}</p>
        }
        @if (error()) {
          <p class="error">{{ error() }}</p>
        }
      }

      @if (tabletPinStep() === 'first') {
        <app-pin-pad [label]="'settings.tablet_pin' | t" (done)="tabletFirst($event)" />
      } @else if (tabletPinStep() === 'again') {
        <app-pin-pad [label]="'welcome.pin_again' | t" (done)="tabletAgain($event)" />
      } @else {
        @if (hasTabletPin()) {
          <p class="saved">{{ 'settings.tablet_pin_set' | t }}</p>
        }
        <button type="button" class="btn big" (click)="tabletPinStep.set('first')">{{ 'settings.tablet_pin' | t }}</button>
        <p class="hint">{{ 'settings.tablet_pin_hint' | t }}</p>
      }
      @if (pinError()) {
        <p class="error">{{ pinError() }}</p>
      }

      <div class="q">
        <span class="q-text">{{ 'settings.lock_after' | t }}</span>
        <div class="pick-list">
          @for (o of lockOptions; track o) {
            <button type="button" class="pick" [class.on]="session.lockAfter() === o" (click)="session.setLockAfter(o)">{{ lockKey(o) | t }}</button>
          }
        </div>
        <p class="hint">{{ 'settings.lock_hint' | t }}</p>
      </div>

      @if (changingPin()) {
        <app-pin-pad [label]="'welcome.pick_pin' | t" (done)="newPin($event)" />
      } @else {
        <button type="button" class="btn big" (click)="changingPin.set(true)">{{ 'settings.change_pin' | t }}</button>
      }
      @if (session.fingerprintSupported() && !session.hasFingerprint()) {
        <button type="button" class="btn big" (click)="session.addFingerprint()">{{ 'welcome.finger_yes' | t }}</button>
      }
      <p class="hint">{{ 'settings.device' | t: { name: session.me()?.name ?? '', code: session.me()?.deviceCode ?? '' } }}</p>

      <section class="card update">
        <p class="q-text">{{ 'update.title' | t }}</p>
        <p class="hint">{{ version() }}</p>
        <button type="button" class="btn primary big" [disabled]="updating()" (click)="updateNow()">
          {{ (updating() ? 'update.checking' : 'update.button') | t }}
        </button>
        @if (updateNote()) {
          <p class="hint">{{ $any(updateNote()) | t }}</p>
        }
      </section>
    </main>
  `,
})
export class SettingsPage {
  readonly i18n = inject(I18n);
  readonly session = inject(SessionService);
  private books = inject(BooksService);
  readonly langs = LANGS;
  readonly saved = signal(false);
  private updates = inject(UpdatesService);
  readonly updating = signal(false);
  readonly updateNote = signal<Key | ''>('');
  readonly version = computed(() =>
    BUILT_AT ? this.i18n.t('update.version', { when: dateTime(BUILT_AT) }) : this.i18n.t('update.version_dev'),
  );

  /** Look for a newer version now and switch to it, so nobody has to wait or reinstall. */
  async updateNow() {
    this.updating.set(true);
    this.updateNote.set('');
    const r = await this.updates.updateNow();
    this.updating.set(false);
    if (r !== 'reloading') this.updateNote.set(`update.${r}` as Key);
  }
  readonly error = signal('');
  readonly changingPin = signal(false);
  readonly tabletPinStep = signal<'none' | 'first' | 'again'>('none');
  readonly pinError = signal('');
  private firstTabletPin = '';
  readonly weekDays = [1, 2, 3, 4, 5, 6, 7];

  readonly fields: Field[] = [
    { key: 'truckload_kg', label: 'settings.truckload', factor: 1, unit: 'kg' },
    { key: 'target_gap_cents', label: 'settings.target_gap', factor: 100, unit: '₱/kg' },
    { key: 'default_haul_cents_per_kg', label: 'settings.haul_rate', factor: 100, unit: '₱/kg' },
    { key: 'default_daily_cents', label: 'settings.daily_rate', factor: 100, unit: '₱' },
    { key: 'large_expense_cents', label: 'settings.large_expense', factor: 100, unit: '₱' },
    { key: 'cash_count_days', label: 'settings.cash_count_days', factor: 1, unit: '' },
  ];

  private readonly state = computed(() => this.books.state());

  current(f: Field): string {
    const v = setting(this.state(), f.key);
    return v ? String(v / f.factor) : '';
  }

  async save(f: Field, text: string) {
    const n = parseNumber(text);
    if (n == null || n < 0) {
      this.error.set(this.i18n.t('err.bad_input'));
      return;
    }
    // Leaving the box without changing it is not a new setting.
    if (Math.round(n * f.factor) === setting(this.state(), f.key)) return;
    const r = await this.books.submit('set_setting', { key: f.key, value: Math.round(n * f.factor) });
    this.error.set(r.ok ? '' : this.i18n.t(errorKey(r.error)));
    this.saved.set(r.ok);
  }

  readonly payWeekStart = computed(() => setting(this.state(), 'pay_week_start'));
  readonly hasTabletPin = computed(() => this.state().pin.some((p) => p.id === this.session.me()?.id && p.kind === 'staff'));

  readonly lockOptions = LOCK_AFTER;
  lockKey(o: LockAfter): Key {
    return `lock.after_${o}` as Key;
  }

  dayKey(d: number): Key {
    return `day.${d}` as Key;
  }

  async saveWeekStart(d: number) {
    if (d === this.payWeekStart()) return;
    const r = await this.books.submit('set_setting', { key: 'pay_week_start', value: d });
    this.error.set(r.ok ? '' : this.i18n.t(errorKey(r.error)));
    this.saved.set(r.ok);
  }

  tabletFirst(pin: string) {
    if (pinTooEasy(pin)) {
      this.pinError.set(this.i18n.t('pin.too_easy'));
      return;
    }
    this.pinError.set('');
    this.firstTabletPin = pin;
    this.tabletPinStep.set('again');
  }

  /** The tablet PIN goes to the server only as a hash; the site tablet checks it there. */
  async tabletAgain(pin: string) {
    if (pin !== this.firstTabletPin) {
      this.pinError.set(this.i18n.t('welcome.pin_mismatch'));
      this.tabletPinStep.set('first');
      return;
    }
    const { salt, hash } = await newPinHash(pin);
    const r = await this.books.submit('set_pin', { kind: 'staff', salt, hash });
    this.firstTabletPin = '';
    this.tabletPinStep.set('none');
    this.pinError.set(r.ok ? '' : this.i18n.t(errorKey(r.error)));
  }

  async newPin(pin: string) {
    await this.session.setPin(pin);
    this.changingPin.set(false);
    this.saved.set(true);
  }
}
