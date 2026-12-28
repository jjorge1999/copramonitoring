import { Component, inject, signal } from '@angular/core';
import { TPipe } from '../core/i18n';
import { NEWS_SEEN_KEY, newsVersion, parseWhatsNew, type NewsSection } from '../core/whats-new';
import { TopBar } from '../ui/ui';
import { I18n } from '../core/i18n';

/** What's new, from the plain-words changelog. */
@Component({
  selector: 'app-whats-new',
  imports: [TPipe, TopBar],
  template: `
    <app-top [title]="'news.title' | t" />
    <main class="page">
      @for (s of sections(); track s.title) {
        <section class="card">
          <h2>{{ s.title }}</h2>
          @for (n of s.notes; track n) {
            <p>{{ n }}</p>
          }
          @if (s.items.length) {
            <ul class="news">
              @for (i of s.items; track i.lead + i.text) {
                <li>
                  @if (i.lead) {
                    <strong>{{ i.lead }}</strong>
                  }
                  {{ i.text }}
                </li>
              }
            </ul>
          }
        </section>
      } @empty {
        <p>{{ (failed() ? 'news.offline' : 'news.loading') | t }}</p>
      }
    </main>
  `,
})
export class WhatsNewPage {
  readonly i18n = inject(I18n);
  readonly sections = signal<NewsSection[]>([]);
  readonly failed = signal(false);

  constructor() {
    void loadNews().then((s) => {
      if (!s) return this.failed.set(true);
      this.sections.set(s);
      // Reading it here counts as seen.
      localStorage.setItem(NEWS_SEEN_KEY, newsVersion(s));
    });
  }
}

export async function loadNews(): Promise<NewsSection[] | null> {
  try {
    const res = await fetch('/WHATS-NEW.md', { cache: 'no-cache' });
    if (!res.ok) return null;
    return parseWhatsNew(await res.text());
  } catch {
    return null;
  }
}
