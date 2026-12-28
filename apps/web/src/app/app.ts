import { Component, effect, inject, signal } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { BooksService } from './core/books.service';
import { I18n } from './core/i18n';
import { SessionService } from './core/session.service';
import { UpdatesService } from './core/updates.service';
import { InstallService } from './core/install.service';
import { installAppFeel } from './core/app-feel';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  template: `
    @if (ready()) {
      <router-outlet />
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
