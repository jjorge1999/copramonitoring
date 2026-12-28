import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { live, loaderStatus, logsOn, manilaDate, missingTimeOuts, tabletJobs, type TimeLog, type TimeType, type Worker } from '@copra/core';
import { BooksService } from '../core/books.service';
import type { Key } from '../core/dict';
import { date, manilaDay, time } from '../core/format';
import { I18n, TPipe } from '../core/i18n';
import { nameOf } from '../core/names';
import { NumberInput, PickList, ReadBack, TopBar, errorKey } from '../ui/ui';

type Mode = 'list' | 'fix_who' | 'fix_what' | 'fix_day' | 'fix_time' | 'fix_why' | 'fix_readback' | 'job_desc' | 'job_sacks' | 'job_readback' | 'mistake' | 'mistake_why';

const TAP_LABEL: Record<TimeType, Key> = { in: 'tab.in', lunch: 'tab.lunch', break: 'tab.break', back: 'tab.back', out: 'tab.out' };
const TAPS: TimeType[] = ['in', 'lunch', 'break', 'back', 'out'];

/**
 * The manager's (and owners') view of the loaders today: who timed in and
 * when, lunch and breaks, time out, and the loading work. A missed tap is
 * added here with the reason; a wrong tap is marked a mistake. Both are kept
 * with who did it, and paid days cannot be changed.
 */
@Component({
  selector: 'app-loaders',
  imports: [TPipe, TopBar, PickList, ReadBack, NumberInput, RouterLink],
  template: `
    <app-top [title]="'more.loaders' | t" [back]="mode() === 'list' ? null : backFn" />
    <main class="page wide">
      @switch (mode()) {
        @case ('list') {
          <p class="hint">{{ date(today()) }}</p>
          <ul class="rows">
            @for (r of rows(); track r.worker.id) {
              <li>
                <div class="row-main">
                  <strong>{{ r.worker.name }}</strong>
                  <span>{{ r.statusText }}</span>
                </div>
                <small>{{ r.line }}</small>
                @for (f of r.fixes; track f) {
                  <small>{{ f }}</small>
                }
              </li>
            } @empty {
              <p>{{ 'ldr.none' | t }}</p>
            }
          </ul>
          @for (m of missing(); track m.workerId + m.date) {
            <button type="button" class="alert" (click)="fixMissingOut(m.workerId, m.date)">{{ name(m.workerId) }} · {{ date(m.date) }}: {{ 'ldr.no_out' | t }}</button>
          }
          <!-- Fixing taps is now and then, so the two sit side by side, not as big main buttons. -->
          <div class="pair">
            <button type="button" class="btn" (click)="go('fix_who')">{{ 'ldr.fix' | t }}</button>
            <button type="button" class="btn" (click)="startMistake()">{{ 'ldr.mistake_tap' | t }}</button>
          </div>

          <h2>{{ 'ldr.jobs' | t }}</h2>
          <ul class="rows">
            @for (j of jobs(); track j.id) {
              <li>
                <div class="row-main">
                  <span>{{ j.label }}</span>
                  <small>{{ date(j.date) }}</small>
                </div>
                @if (j.crew) {
                  <small>{{ 'ldr.crew' | t: { names: j.crew } }}</small>
                }
              </li>
            }
          </ul>
          <button type="button" class="btn big" (click)="startJob()">{{ 'ldr.job_add' | t }}</button>
          <a class="btn big" routerLink="/pay">{{ 'more.pay' | t }}</a>
        }

        @case ('fix_who') {
          <app-pick [label]="'ldr.fix_who' | t" [items]="loaderItems()" [selected]="worker()?.id ?? null" (picked)="pickWorker($event)" />
        }
        @case ('fix_what') {
          <p class="q-text">{{ 'ldr.fix_what' | t }}</p>
          @for (tap of taps; track tap) {
            <button type="button" class="btn big" (click)="tapType.set(tap); go('fix_day')">{{ tapLabel(tap) | t }}</button>
          }
        }
        @case ('fix_day') {
          <p class="q-text">{{ 'ldr.fix_day' | t }}</p>
          <button type="button" class="btn big" (click)="day.set(today()); go('fix_time')">{{ 'ldr.today' | t }} · {{ date(today()) }}</button>
          <button type="button" class="btn big" (click)="day.set(yesterday()); go('fix_time')">{{ 'ldr.yesterday' | t }} · {{ date(yesterday()) }}</button>
        }
        @case ('fix_time') {
          <label class="q">
            <span class="q-text">{{ 'ldr.fix_time' | t }}</span>
            <input class="num" type="time" [value]="clockTime()" (input)="clockTime.set($any($event.target).value)" />
          </label>
          <button type="button" class="btn primary big" [disabled]="!validTime()" (click)="go('fix_why')">{{ 'common.next' | t }}</button>
        }
        @case ('fix_why') {
          <p class="q-text">{{ 'ldr.fix_why' | t }}</p>
          <button type="button" class="btn big" (click)="why.set(t('ldr.why_forgot')); go('fix_readback')">{{ 'ldr.why_forgot' | t }}</button>
          <button type="button" class="btn big" (click)="why.set(t('ldr.why_tablet')); go('fix_readback')">{{ 'ldr.why_tablet' | t }}</button>
          <label class="q">
            <span class="q-text">{{ 'ldr.other_why' | t }}</span>
            <input class="search" [value]="otherWhy()" (input)="otherWhy.set($any($event.target).value)" />
          </label>
          <button type="button" class="btn primary big" [disabled]="!otherWhy().trim()" (click)="why.set(otherWhy().trim()); go('fix_readback')">{{ 'common.next' | t }}</button>
        }
        @case ('fix_readback') {
          <app-readback [sentence]="fixSentence()" [error]="error()" [busy]="busy()" (yes)="saveFix()" (no)="go('list')" />
        }

        @case ('mistake') {
          <p class="q-text">{{ 'ldr.mistake_tap' | t }}</p>
          @for (l of recentTaps(); track l.id) {
            <button type="button" class="pick" (click)="tapToVoid.set(l); go('mistake_why')">
              <span>{{ name(l.workerId) }} · {{ tapLabel(l.type) | t }}</span>
              <small>{{ date(l.at) }} {{ time(l.at) }}</small>
            </button>
          } @empty {
            <p>{{ 'list.empty' | t }}</p>
          }
        }
        @case ('mistake_why') {
          <label class="q">
            <span class="q-text">{{ 'list.why' | t }}</span>
            <input class="search" [value]="otherWhy()" (input)="otherWhy.set($any($event.target).value)" />
          </label>
          @if (error()) {
            <p class="error">{{ error() }}</p>
          }
          <button type="button" class="btn no big" [disabled]="!otherWhy().trim() || busy()" (click)="saveMistake()">{{ 'list.mistake' | t }}</button>
        }

        @case ('job_desc') {
          <label class="q">
            <span class="q-text">{{ 'ldr.job_desc' | t }}</span>
            <input class="search" [value]="jobDesc()" (input)="jobDesc.set($any($event.target).value)" />
          </label>
          <button type="button" class="btn primary big" [disabled]="!jobDesc().trim()" (click)="go('job_sacks')">{{ 'common.next' | t }}</button>
        }
        @case ('job_sacks') {
          <app-number [label]="'ldr.job_sacks' | t" [(value)]="sacks" (enter)="go('job_readback')" />
          <button type="button" class="btn primary big" (click)="go('job_readback')">{{ sacks() ? ('common.next' | t) : ('common.skip' | t) }}</button>
        }
        @case ('job_readback') {
          <app-readback [sentence]="'ldr.job_readback' | t: { job: jobDesc().trim() + (sacks() ? ' (' + sacks() + ')' : '') }" [error]="error()" [busy]="busy()" (yes)="saveJob()" (no)="go('list')" />
        }
      }
    </main>
  `,
})
export class LoadersPage {
  private books = inject(BooksService);
  private i18n = inject(I18n);
  readonly date = date;
  readonly time = time;
  readonly taps = TAPS;

  readonly mode = signal<Mode>('list');
  readonly worker = signal<Worker | null>(null);
  readonly tapType = signal<TimeType>('out');
  readonly day = signal(manilaDay());
  readonly clockTime = signal('');
  readonly why = signal('');
  readonly otherWhy = signal('');
  readonly jobDesc = signal('');
  readonly sacks = signal<number | null>(null);
  readonly tapToVoid = signal<TimeLog | null>(null);
  readonly error = signal('');
  readonly busy = signal(false);
  readonly backFn = () => this.go('list');

  readonly today = computed(() => manilaDay());
  readonly yesterday = computed(() => manilaDay(-1));

  t(key: Key, params?: Record<string, string | number>) {
    return this.i18n.t(key, params);
  }

  tapLabel(tap: TimeType): Key {
    return TAP_LABEL[tap];
  }

  name(id: string) {
    return nameOf(this.books.state(), id);
  }

  go(mode: Mode) {
    this.error.set('');
    this.mode.set(mode);
  }

  readonly rows = computed(() => {
    const s = this.books.state();
    const now = new Date().toISOString();
    const today = manilaDate(now);
    return s.worker
      .filter((w) => w.kind === 'loader')
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((worker) => {
        const logs = logsOn(s, worker.id, today);
        const status = loaderStatus(s, worker.id, now);
        const statusText = this.t(status === 'off' ? (logs.length ? 'tab.out' : 'tab.status_off') : status === 'lunch' ? 'tab.lunch' : status === 'break' ? 'tab.break' : 'tab.in');
        const line = logs.map((l) => `${this.t(TAP_LABEL[l.type])} ${time(l.at)}`).join(' · ');
        const fixes = logs.filter((l) => l.addedBy).map((l) => `${this.t(TAP_LABEL[l.type])} ${time(l.at)}: ${this.t('ldr.added_by', { name: nameOf(s, l.addedBy), why: l.note ?? '' })}`);
        return { worker, statusText, line, fixes, shown: !worker.removedAt || logs.length > 0 };
      })
      .filter((r) => r.shown);
  });

  readonly jobs = computed(() => {
    const s = this.books.state();
    return tabletJobs(s, new Date().toISOString()).map((j) => ({
      id: j.id,
      date: j.date,
      label: j.deliveryId ? this.t('tab.job_truck', { name: j.description }) : j.description + (j.sacks ? ` (${j.sacks})` : ''),
      crew: s.loading_job_crew
        .filter((c) => c.jobId === j.id)
        .map((c) => nameOf(s, c.workerId))
        .join(', '),
    }));
  });

  /** Earlier days a loader timed in but never out. */
  readonly missing = computed(() => missingTimeOuts(this.books.state(), new Date().toISOString()));

  fixMissingOut(workerId: string, day: string) {
    this.worker.set(this.books.state().worker.find((w) => w.id === workerId) ?? null);
    this.tapType.set('out');
    this.day.set(day);
    this.go('fix_time');
  }

  readonly loaderItems = computed(() =>
    this.books
      .state()
      .worker.filter((w) => w.kind === 'loader' && !w.removedAt)
      .map((w) => ({ id: w.id, label: w.name })),
  );

  pickWorker(id: string) {
    this.worker.set(this.books.state().worker.find((w) => w.id === id) ?? null);
    this.go('fix_what');
  }

  readonly validTime = computed(() => /^([01]\d|2[0-3]):[0-5]\d$/.test(this.clockTime()));

  readonly fixSentence = computed(() =>
    this.t('ldr.fix_readback', {
      what: this.t(TAP_LABEL[this.tapType()]),
      name: this.worker()?.name ?? '',
      date: date(this.day()),
      time: this.clockTime(),
      why: this.why(),
    }),
  );

  async saveFix() {
    this.busy.set(true);
    const r = await this.books.submit('fix_time', { workerId: this.worker()!.id, type: this.tapType(), date: this.day(), time: this.clockTime(), note: this.why() });
    this.busy.set(false);
    if (!r.ok) return this.error.set(this.t(errorKey(r.error)));
    this.reset();
  }

  /** Taps from the last two days, newest first. */
  readonly recentTaps = computed(() => {
    const from = manilaDay(-1);
    return live(this.books.state().time_log)
      .filter((l) => manilaDate(l.at) >= from)
      .sort((a, b) => b.at.localeCompare(a.at));
  });

  startMistake() {
    this.otherWhy.set('');
    this.go('mistake');
  }

  async saveMistake() {
    this.busy.set(true);
    const r = await this.books.submit('void', { target: 'time_log', targetId: this.tapToVoid()!.id, reason: this.otherWhy().trim() });
    this.busy.set(false);
    if (!r.ok) return this.error.set(this.t(errorKey(r.error)));
    this.reset();
  }

  startJob() {
    this.jobDesc.set('');
    this.sacks.set(null);
    this.go('job_desc');
  }

  async saveJob() {
    this.busy.set(true);
    const r = await this.books.submit('loading_job_add', { description: this.jobDesc().trim(), ...(this.sacks() ? { sacks: Math.round(this.sacks()!) } : {}) });
    this.busy.set(false);
    if (!r.ok) return this.error.set(this.t(errorKey(r.error)));
    this.reset();
  }

  private reset() {
    this.worker.set(null);
    this.clockTime.set('');
    this.why.set('');
    this.otherWhy.set('');
    this.tapToVoid.set(null);
    this.go('list');
  }
}
