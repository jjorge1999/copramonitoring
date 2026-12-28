import { Component, computed, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { BooksService } from '../core/books.service';
import { TPipe } from '../core/i18n';
import { SessionService } from '../core/session.service';
import { TopBar } from '../ui/ui';

@Component({
  selector: 'app-more',
  imports: [TPipe, TopBar, RouterLink],
  template: `
    <app-top [title]="'home.more' | t" />
    <main class="page">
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
          <a class="btn big" routerLink="/pca">{{ 'pca.title' | t }}</a>
        }
      </div>
      <h2>{{ 'more.g_app' | t }}</h2>
      <div class="stack">
        <a class="btn big" routerLink="/checks">{{ 'checks.title' | t }}</a>
        <a class="btn big" routerLink="/settings">{{ 'more.settings' | t }}</a>
        <button type="button" class="btn big" (click)="lock()">{{ 'more.lock' | t }}</button>
      </div>
    </main>
  `,
})
export class MorePage {
  readonly session = inject(SessionService);
  private books = inject(BooksService);
  private router = inject(Router);
  readonly pending = computed(() => this.books.state().request.filter((r) => r.status === 'pending').length);

  lock() {
    this.session.lockNow();
    void this.router.navigateByUrl('/lock');
  }
}
