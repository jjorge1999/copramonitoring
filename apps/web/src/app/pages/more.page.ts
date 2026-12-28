import { Component, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { BooksService } from '../core/books.service';
import { I18n, TPipe } from '../core/i18n';
import { SessionService } from '../core/session.service';
import { ReadBack, TopBar, errorKey } from '../ui/ui';
import { InstallPanel } from '../ui/install';
import { APK_URL, InstallService } from '../core/install.service';

@Component({
  selector: 'app-more',
  imports: [TPipe, TopBar, RouterLink, ReadBack, InstallPanel],
  template: `
    <app-top [title]="'home.more' | t" [back]="confirming() ? cancelBack : null" />
    <main class="page">
      @if (confirming()) {
        <app-readback
          [sentence]="'signout.q' | t: { name: session.me()?.name ?? '' }"
          [warnings]="signOutWarnings()"
          [error]="error()"
          [yesLabel]="'signout.yes' | t"
          [busy]="busy()"
          (yes)="signOut()"
          (no)="confirming.set(false)"
        />
      } @else {
      @if (session.isOwner()) {
        <div class="stack">
          <a class="btn big" routerLink="/summary">{{ 'sum.title' | t }}</a>
          <a class="btn big" routerLink="/approvals">{{ 'appr.title' | t }} @if (pending()) { ({{ pending() }}) }</a>
        </div>
      }
      <h2>{{ 'more.g_copra' | t }}</h2>
      <div class="stack">
        <a class="btn big" routerLink="/price">{{ 'more.price' | t }}</a>
        <a class="btn big" routerLink="/count">{{ 'more.count' | t }}</a>
        <a class="btn big" routerLink="/bodega">{{ 'more.bodega' | t }}</a>
        <a class="btn big" routerLink="/farmers">{{ 'more.farmers' | t }}</a>
      </div>
      <h2>{{ 'more.g_people' | t }}</h2>
      <div class="stack">
        <a class="btn big" routerLink="/loaders">{{ 'more.loaders' | t }}</a>
        <a class="btn big" routerLink="/pay">{{ 'more.pay' | t }}</a>
        <a class="btn big" routerLink="/workers">{{ 'more.workers' | t }}</a>
      </div>
      <h2>{{ 'more.g_records' | t }}</h2>
      <div class="stack">
        @if (session.isOwner()) {
          <a class="btn big" routerLink="/capital">{{ 'more.capital' | t }}</a>
        }
        <a class="btn big" routerLink="/list/prices">{{ 'list.prices' | t }}</a>
        <a class="btn big" routerLink="/list/purchases">{{ 'list.purchases' | t }}</a>
        <a class="btn big" routerLink="/list/deliveries">{{ 'list.deliveries' | t }}</a>
        <a class="btn big" routerLink="/list/cash">{{ 'list.cash' | t }}</a>
        <a class="btn big" routerLink="/list/advances">{{ 'list.advances' | t }}</a>
        @if (session.isOwner()) {
          <a class="btn big" routerLink="/list/health">{{ 'list.health' | t }}</a>
          <a class="btn big" routerLink="/shareholders">{{ 'more.shareholders' | t }}</a>
          <a class="btn big" routerLink="/list/deleted">{{ 'list.deleted' | t }}</a>
          <a class="btn big" routerLink="/pca">{{ 'pca.title' | t }}</a>
        }
      </div>
      <h2>{{ 'more.g_app' | t }}</h2>
      <app-install [signedIn]="true" [apkFile]="false" />
      @if (install.apkReady()) {
        <section class="card apk">
          <p class="q-text">{{ 'install.apk_title' | t }}</p>
          <p class="hint">{{ 'install.apk_who' | t }}</p>
          <a class="btn big" [href]="apk" download>{{ 'install.apk' | t }}</a>
          <p class="hint">{{ 'install.apk_note' | t }}</p>
        </section>
      }
      <div class="stack">
        <a class="btn big" routerLink="/whats-new">{{ 'news.title' | t }}</a>
        <a class="btn big" routerLink="/checks">{{ 'checks.title' | t }}</a>
        <a class="btn big" routerLink="/settings">{{ 'more.settings' | t }}</a>
        <button type="button" class="btn big" (click)="lock()">{{ 'more.lock' | t }}</button>
        <button type="button" class="btn big no" (click)="error.set(''); confirming.set(true)">{{ 'signout.button' | t }}</button>
      </div>
      }
    </main>
  `,
})
export class MorePage {
  readonly session = inject(SessionService);
  readonly install = inject(InstallService);
  readonly apk = APK_URL;
  private books = inject(BooksService);
  private router = inject(Router);
  readonly pending = computed(() => this.books.state().request.filter((r) => r.status === 'pending').length);

  private i18n = inject(I18n);
  readonly confirming = signal(false);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly cancelBack = () => this.confirming.set(false);
  readonly signOutWarnings = computed(() => {
    const n = this.books.outbox().length;
    return [this.i18n.t('signout.what'), ...(n ? [this.i18n.t('signout.unsent', { n })] : [])];
  });

  /** Send what is waiting, then sign this phone out and go back to the setup-code screen. */
  async signOut() {
    this.busy.set(true);
    this.error.set('');
    try {
      await this.books.sync();
      const left = this.books.outbox().length;
      if (left) {
        this.error.set(this.i18n.t('signout.still_unsent', { n: left }));
        return;
      }
      const r = await this.session.signOut();
      if (!r.ok) {
        this.error.set(this.i18n.t(errorKey(r.error)));
        return;
      }
      this.leave();
    } finally {
      this.busy.set(false);
    }
  }

  /** A full reload, so nothing of the person who signed out stays in memory. Swapped in tests. */
  leave: () => void = () => window.location.assign('/welcome');

  lock() {
    this.session.lockNow();
    void this.router.navigateByUrl('/lock');
  }
}
