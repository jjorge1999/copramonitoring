import { Component, computed, inject } from '@angular/core';
import { runChecks, type CommandEnvelope } from '@copra/core';
import { BooksService } from '../core/books.service';
import type { Key } from '../core/dict';
import { dateTime, perKg, pesos } from '../core/format';
import { nameOf } from '../core/names';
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
          <li class="check-row" [class.bad]="!c.ok && c.level === 'error'" [class.warnrow]="!c.ok && c.level === 'warn'">
            <div class="check-main">
              <span class="check-icon" [class.ok]="c.ok" [class.warn]="!c.ok && c.level === 'warn'" [class.bad]="!c.ok && c.level === 'error'" aria-hidden="true">{{ c.ok ? '✓' : c.level === 'error' ? '✗' : '!' }}</span>
              <span>{{ c.label }}</span>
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
                <span>{{ cmdLabel(p.command.type) }} · {{ dateTime(p.command.at) }}@if (detail(p.command); as d) { · {{ d }}}</span>
                <button type="button" class="btn small" (click)="books.dismissProblem(p.command.id)">{{ 'common.ok' | t }}</button>
              </div>
              <small>{{ errText(p.error) }} {{ 'checks.redo' | t }}</small>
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

  /** Enough of the entry to recognise it and do it again: the ticket, the person, the amount. */
  detail(cmd: CommandEnvelope): string {
    const p = cmd.payload ?? {};
    const s = this.books.state();
    const parts: string[] = [];
    if (typeof p['ticketNo'] === 'string') parts.push(p['ticketNo']);
    for (const k of ['farmerId', 'partyId', 'workerId', 'buyerId', 'toHolder']) {
      if (typeof p[k] === 'string') parts.push(nameOf(s, p[k] as string));
    }
    if (typeof p['name'] === 'string') parts.push(p['name']);
    if (typeof p['grossKg'] === 'number') parts.push(`${p['grossKg']} kg`);
    for (const k of ['amountCents', 'countedCents', 'receivedCents']) {
      if (typeof p[k] === 'number') parts.push(pesos(p[k] as number));
    }
    if (typeof p['centsPerKg'] === 'number') parts.push(perKg(p['centsPerKg'] as number));
    return parts.filter((x) => x && x !== '?').join(' · ');
  }

  errText(code: string) {
    return this.i18n.t(errorKey(code));
  }
}
