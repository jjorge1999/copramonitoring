import { Component, afterNextRender, inject, input, output, signal } from '@angular/core';
import { Router } from '@angular/router';
import { I18n, TPipe } from '../core/i18n';
import { SessionService } from '../core/session.service';

/** Big 4-digit keypad. */
@Component({
  selector: 'app-pin-pad',
  template: `
    <p class="q-text center">{{ label() }}</p>
    <div class="pin-dots" aria-live="polite">
      @for (i of [0, 1, 2, 3]; track i) {
        <span class="dot" [class.full]="digits().length > i"></span>
      }
    </div>
    <div class="keypad">
      @for (k of keys; track k) {
        @if (k === '') {
          <span></span>
        } @else {
          <button type="button" class="key" [disabled]="disabled()" (click)="press(k)" [attr.aria-label]="k === '⌫' ? 'delete' : k">{{ k }}</button>
        }
      }
    </div>
  `,
})
export class PinPad {
  label = input.required<string>();
  disabled = input(false);
  done = output<string>();
  readonly digits = signal('');
  readonly keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'];

  press(k: string) {
    if (k === '⌫') {
      this.digits.update((d) => d.slice(0, -1));
      return;
    }
    const next = this.digits() + k;
    this.digits.set(next);
    if (next.length === 4) {
      this.done.emit(next);
      setTimeout(() => this.digits.set(''), 150);
    }
  }
}

@Component({
  selector: 'app-lock',
  imports: [TPipe, PinPad],
  template: `
    <main class="page">
      <h1 class="center">{{ session.me()?.name }}</h1>
      <app-pin-pad [label]="'lock.enter_pin' | t" [disabled]="waiting()" (done)="check($event)" />
      @if (message()) {
        <p class="error center">{{ message() }}</p>
      }
      @if (session.hasFingerprint()) {
        <button type="button" class="btn big" (click)="finger()">{{ 'lock.use_finger' | t }}</button>
      }
    </main>
  `,
})
export class LockPage {
  readonly session = inject(SessionService);
  private i18n = inject(I18n);
  private router = inject(Router);
  readonly message = signal('');
  readonly waiting = signal(false);

  constructor() {
    if (this.session.isSite()) void this.router.navigateByUrl('/tablet');
    else if (!this.session.device() || !this.session.hasPin()) void this.router.navigateByUrl('/welcome');
    else if (this.session.unlocked()) void this.router.navigateByUrl('/');
    afterNextRender(() => {
      if (this.session.hasFingerprint()) void this.finger();
    });
  }

  async check(pin: string) {
    const r = await this.session.checkPin(pin);
    if (r.result === 'ok') {
      void this.router.navigateByUrl('/');
    } else if (r.result === 'wrong') {
      this.message.set(this.i18n.t('lock.wrong', { n: r.triesLeft }));
    } else {
      this.waiting.set(true);
      this.message.set(this.i18n.t('lock.locked', { min: Math.ceil(r.waitMs / 60000) }));
      setTimeout(() => {
        this.waiting.set(false);
        this.message.set('');
      }, r.waitMs);
    }
  }

  async finger() {
    if (await this.session.unlockWithFingerprint()) void this.router.navigateByUrl('/');
  }
}
