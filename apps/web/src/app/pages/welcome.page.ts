import { deviceKind } from '../core/device-name';
import { Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { BooksService } from '../core/books.service';
import { I18n, LANGS, TPipe } from '../core/i18n';
import { SessionService } from '../core/session.service';
import { errorKey } from '../ui/ui';
import { PinPad } from './lock.page';

/**
 * First time on a phone: Jomz gives a setup code, the person picks a 4-digit
 * PIN (twice), and can turn on fingerprint or face unlock.
 */
@Component({
  selector: 'app-welcome',
  imports: [TPipe, PinPad],
  template: `
    <main class="page">
      <div class="langs">
        @for (l of langs; track l.id) {
          <button type="button" class="chip" [class.on]="i18n.lang() === l.id" (click)="i18n.setLang(l.id)">{{ l.label }}</button>
        }
      </div>

      @switch (step()) {
        @case ('code') {
          <h1>{{ 'welcome.title' | t }}</h1>
          <label class="q">
            <span class="q-text">{{ 'welcome.code' | t }}</span>
            <input class="num" type="text" inputmode="numeric" maxlength="9" autocomplete="one-time-code" [value]="code()" (input)="code.set($any($event.target).value)" (keydown.enter)="!busy() && code().replace(' ', '').length === 8 && enroll()" />
          </label>
          @if (error()) {
            <p class="error">{{ error() }}</p>
          }
          <button type="button" class="btn primary big" [disabled]="busy() || code().replace(' ', '').length !== 8" (click)="enroll()">{{ 'common.next' | t }}</button>
          <p class="hint">{{ 'welcome.code_hint' | t }}</p>
        }
        @case ('pin') {
          <h1>{{ 'welcome.hello' | t: { name: session.me()?.name ?? '' } }}</h1>
          <app-pin-pad [label]="'welcome.pick_pin' | t" (done)="firstPin.set($event); step.set('pin2')" />
        }
        @case ('pin2') {
          <app-pin-pad [label]="'welcome.pin_again' | t" (done)="confirmPin($event)" />
          @if (error()) {
            <p class="error">{{ error() }}</p>
          }
        }
        @case ('finger') {
          <h1>{{ 'welcome.finger_title' | t }}</h1>
          <p>{{ 'welcome.finger_text' | t }}</p>
          <button type="button" class="btn primary big" (click)="addFinger()">{{ 'welcome.finger_yes' | t }}</button>
          <button type="button" class="btn big" (click)="finish()">{{ 'welcome.finger_no' | t }}</button>
          @if (error()) {
            <p class="error">{{ error() }}</p>
          }
        }
      }
    </main>
  `,
})
export class WelcomePage {
  readonly i18n = inject(I18n);
  readonly session = inject(SessionService);
  private books = inject(BooksService);
  private router = inject(Router);
  readonly langs = LANGS;
  readonly step = signal<'code' | 'pin' | 'pin2' | 'finger'>(this.session.device() ? 'pin' : 'code');
  readonly code = signal('');
  readonly firstPin = signal('');
  readonly error = signal('');
  readonly busy = signal(false);

  async enroll() {
    this.busy.set(true);
    this.error.set('');
    const r = await this.session.enroll(this.code().replace(/\D/g, ''), deviceKind(navigator.userAgent));
    this.busy.set(false);
    if (!r.ok) {
      this.error.set(this.i18n.t(errorKey(r.error)));
      return;
    }
    await this.books.init();
    // The site tablet is shared: loaders use their own PINs, so it gets no phone PIN.
    if (this.session.isSite()) {
      void this.router.navigateByUrl('/tablet');
      return;
    }
    this.step.set('pin');
  }

  async confirmPin(pin: string) {
    if (pin !== this.firstPin()) {
      this.error.set(this.i18n.t('welcome.pin_mismatch'));
      this.step.set('pin');
      return;
    }
    this.error.set('');
    await this.session.setPin(pin);
    if (this.session.fingerprintSupported()) this.step.set('finger');
    else void this.finish();
  }

  async addFinger() {
    if (await this.session.addFingerprint()) void this.finish();
    else this.error.set(this.i18n.t('welcome.finger_failed'));
  }

  finish() {
    return this.router.navigateByUrl('/');
  }
}
