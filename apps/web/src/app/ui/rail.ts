import { Component, computed, inject } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { BooksService } from '../core/books.service';
import { TPipe } from '../core/i18n';
import { SessionService } from '../core/session.service';

/**
 * The side menu on an iPad held sideways and on a computer (CSS shows it from
 * 1000px wide). Phones keep the home screen's big buttons; nothing here moves
 * on a phone. Every place is one tap, and the place you are on is marked.
 */
@Component({
  selector: 'app-rail',
  imports: [RouterLink, RouterLinkActive, TPipe],
  template: `
    <nav class="rail" [attr.aria-label]="'rail.label' | t">
      <a class="rail-brand" routerLink="/">
        <img src="icons/icon-192x192.png" alt="" width="36" height="36" />
        <span>Copra</span>
      </a>
      <a class="rail-link" routerLink="/" routerLinkActive="on" [routerLinkActiveOptions]="{ exact: true }">{{ 'rail.home' | t }}</a>
      <p class="rail-group">{{ 'rail.g_do' | t }}</p>
      <a class="rail-link" routerLink="/buy" routerLinkActive="on">{{ 'home.buy' | t }}</a>
      <a class="rail-link" routerLink="/deliver" routerLinkActive="on">{{ 'home.deliver' | t }}</a>
      <a class="rail-link" routerLink="/cash-out" routerLinkActive="on">{{ 'home.cash_out' | t }}</a>
      <a class="rail-link" routerLink="/advance" routerLinkActive="on">{{ 'home.advance' | t }}</a>
      @if (session.isOwner()) {
        <a class="rail-link" routerLink="/approvals" routerLinkActive="on"
          >{{ 'appr.title' | t }}@if (pending()) {<span class="rail-count">{{ pending() }}</span>}</a
        >
      }
      <p class="rail-group">{{ 'rail.g_see' | t }}</p>
      @if (session.isOwner()) {
        <a class="rail-link" routerLink="/summary" routerLinkActive="on">{{ 'sum.title' | t }}</a>
      }
      <a class="rail-link" routerLink="/farmers" routerLinkActive="on">{{ 'rail.farmers' | t }}</a>
      <a class="rail-link" routerLink="/loaders" routerLinkActive="on">{{ 'rail.loaders' | t }}</a>
      <a class="rail-link" routerLink="/pay" routerLinkActive="on">{{ 'rail.pay' | t }}</a>
      <a class="rail-link" routerLink="/more" routerLinkActive="on">{{ 'home.more' | t }}</a>
      <p class="rail-who">{{ session.me()?.name }}</p>
    </nav>
  `,
})
export class Rail {
  readonly session = inject(SessionService);
  private books = inject(BooksService);
  readonly pending = computed(() => this.books.state().request.filter((r) => r.status === 'pending').length);
}
