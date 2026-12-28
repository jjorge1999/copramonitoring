import { Component, computed, effect, inject, signal } from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { filter, map } from 'rxjs';
import { Rail } from './ui/rail';
import { BooksService } from './core/books.service';
import { I18n } from './core/i18n';
import { SessionService } from './core/session.service';
import { UpdatesService } from './core/updates.service';
import { InstallService } from './core/install.service';
import { installAppFeel } from './core/app-feel';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, Rail],
  template: `
    @if (ready()) {
      <div class="shell" [class.with-rail]="showRail()">
        @if (showRail()) {
          <app-rail />
        }
        <div class="shell-main"><router-outlet /></div>
      </div>
    } @else {
      <p class="loading">…</p>
    }
  `,
})
export class App {
  private session = inject(SessionService);
  private books = inject(BooksService);
  readonly ready = signal(false);

  private router = inject(Router);
  private path = toSignal(
    this.router.events.pipe(
      filter((e) => e instanceof NavigationEnd),
      map((e) => (e as NavigationEnd).urlAfterRedirects.split(/[?#]/)[0]),
    ),
    { initialValue: '' },
  );
  /** The side menu (wide screens only, by CSS) shows inside the app, never on the setup, PIN, tablet or signing screens. */
  readonly showRail = computed(() => {
    const s = this.session;
    const p = this.path();
    if (!this.ready() || !p || !s.device() || s.isSite() || !s.hasPin() || !s.unlocked()) return false;
    return !['/intro', '/welcome', '/lock', '/setup', '/tablet'].includes(p) && !p.startsWith('/sign');
  });

  constructor() {
    document.documentElement.lang = inject(I18n).lang();
    void this.start();
    inject(UpdatesService).start();
    // Catch Android's install prompt early; it fires once, soon after the page opens.
    inject(InstallService);
    installAppFeel();
    // When the phone locks while a screen is open (long time away, Lock now, phone removed), show the PIN screen.
    effect(() => {
      const s = this.session;
      if (!this.ready() || !s.device() || s.isSite() || !s.hasPin() || s.unlocked()) return;
      const path = this.router.url.split(/[?#]/)[0];
      if (!['/lock', '/welcome', '/setup', '/tablet'].includes(path)) void this.router.navigateByUrl('/lock');
    });
  }

  private async start() {
    await this.session.init();
    if (this.session.device()) await this.books.init();
    this.ready.set(true);
  }
}
