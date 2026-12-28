import { Component, inject, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { BooksService } from './core/books.service';
import { I18n } from './core/i18n';
import { SessionService } from './core/session.service';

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

  constructor() {
    document.documentElement.lang = inject(I18n).lang();
    void this.start();
  }

  private async start() {
    await this.session.init();
    if (this.session.device()) await this.books.init();
    this.ready.set(true);
  }
}
