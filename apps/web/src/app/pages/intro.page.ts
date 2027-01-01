import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import type { Key } from '../core/dict';
import { I18n, LANGS, TPipe } from '../core/i18n';
import { SessionService } from '../core/session.service';
import { InstallPanel } from '../ui/install';

/**
 * What Copra is, for anyone who opens the site before their phone is set up.
 * A phone that is set up (or the installed app) goes straight into the app.
 * No real names, amounts or business details here: it is public.
 */
@Component({
  selector: 'app-intro',
  imports: [TPipe, RouterLink, InstallPanel],
  template: `
    <div class="intro">
      <header class="intro-bar">
        <span class="brand"><img src="icons/icon-96x96.png" alt="" width="32" height="32" /> Copra</span>
        <span class="langs">
          @for (l of langs; track l.id) {
            <button type="button" class="chip" [class.on]="i18n.lang() === l.id" (click)="i18n.setLang(l.id)">{{ l.label }}</button>
          }
        </span>
      </header>

      <section class="hero">
        <img class="hero-icon" src="icons/icon-512x512.png" alt="" width="112" height="112" />
        <h1>{{ 'intro.title' | t }}</h1>
        <p class="lead">{{ 'intro.lead' | t }}</p>
        <div class="hero-actions">
          @if (session.device()) {
            <a class="btn primary big" routerLink="/">{{ 'intro.open' | t }}</a>
          } @else {
            <a class="btn primary big" routerLink="/welcome">{{ 'intro.setup' | t }}</a>
          }
          <a class="btn big" routerLink="/intro" fragment="install">{{ 'install.title' | t }}</a>
        </div>
      </section>

      <section class="intro-section">
        <h2>{{ 'intro.what_h' | t }}</h2>
        <div class="features">
          @for (f of features; track f) {
            <article class="feature">
              <h3>{{ key('intro.f_' + f + '_h') | t }}</h3>
              <p>{{ key('intro.f_' + f) | t }}</p>
            </article>
          }
        </div>
      </section>

      <section class="intro-section">
        <h2>{{ 'intro.start_h' | t }}</h2>
        <ol class="start">
          <li><strong>{{ 'intro.start_1_h' | t }}</strong> {{ 'intro.start_1' | t }}</li>
          <li><strong>{{ 'intro.start_2_h' | t }}</strong> {{ 'intro.start_2' | t }}</li>
          <li><strong>{{ 'intro.start_3_h' | t }}</strong> {{ 'intro.start_3' | t }}</li>
        </ol>
      </section>

      <section class="intro-section" id="install">
        <h2>{{ 'install.title' | t }}</h2>
        <app-install [signedIn]="!!session.device()" />
        <p class="hint">{{ 'intro.install_any' | t }}</p>
      </section>

      <footer class="intro-foot">
        <p>{{ 'intro.foot' | t }}</p>
      </footer>
    </div>
  `,
})
export class IntroPage {
  readonly i18n = inject(I18n);
  readonly session = inject(SessionService);
  readonly langs = LANGS;
  readonly features = ['buy', 'deliver', 'cash', 'advance', 'tablet', 'dashboard'] as const;
  key(k: string): Key {
    return k as Key;
  }
}
