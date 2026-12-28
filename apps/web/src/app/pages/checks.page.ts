import { Component, computed, inject } from '@angular/core';
import { runChecks } from '@copra/core';
import { BooksService } from '../core/books.service';
import type { Key } from '../core/dict';
import { dateTime } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { TopBar, errorKey } from '../ui/ui';

/** The daily checks that totals agree with their entries, and entries the server refused. */
@Component({
  selector: 'app-checks',
  imports: [TPipe, TopBar],
  template: `
    <app-top [title]="'checks.title' | t" />
    <main class="page">
      <ul class="rows">
        @for (c of checks(); track c.id) {
          <li [class.bad]="!c.ok && c.level === 'error'" [class.warnrow]="!c.ok && c.level === 'warn'">
            <div class="row-main">
              <span>{{ c.label }}</span>
              <strong>{{ c.ok ? '✓' : c.level === 'error' ? '✗' : '!' }}</strong>
            </div>
            @if (!c.ok && c.refs.length) {
              <small>{{ 'checks.records' | t: { n: c.refs.length } }}</small>
            }
          </li>
        }
      </ul>

      @if (books.problems().length) {
        <h2>{{ 'checks.refused' | t }}</h2>
        <ul class="rows">
          @for (p of books.problems(); track p.command.id) {
            <li class="bad">
              <div class="row-main">
                <span>{{ cmdLabel(p.command.type) }} · {{ dateTime(p.command.at) }}</span>
                <button type="button" class="btn small" (click)="books.dismissProblem(p.command.id)">{{ 'common.ok' | t }}</button>
              </div>
              <small>{{ errText(p.error) }}</small>
            </li>
          }
        </ul>
      }
      <p class="hint">{{ 'checks.explain' | t }}</p>
    </main>
  `,
})
export class ChecksPage {
  readonly books = inject(BooksService);
  private i18n = inject(I18n);
  readonly dateTime = dateTime;

  readonly checks = computed(() =>
    runChecks(this.books.state(), new Date().toISOString()).map((c) => ({ ...c, label: this.i18n.t(`check.${c.id}` as Key) })),
  );

  cmdLabel(type: string) {
    return this.i18n.t(`cmd.${type}` as Key);
  }

  errText(code: string) {
    return this.i18n.t(errorKey(code));
  }
}
