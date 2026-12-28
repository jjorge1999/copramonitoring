import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { UpdatesService } from '../core/updates.service';
import {
  NEXT_TAPS,
  acceptedRateAt,
  loaderStatus,
  logsOn,
  manilaDate,
  myRecord,
  openRate,
  setting,
  tabletJobs,
  type AppUser,
  type LoadingJob,
  type PayType,
  type TimeType,
  type Worker,
  type WorkerRate,
} from '@copra/core';
import { BooksService } from '../core/books.service';
import { acceptKey, acceptRate, rateText } from '../core/pay-text';
import type { Key } from '../core/dict';
import { date, dateTime, pesos, time } from '../core/format';
import { I18n, LANGS, TPipe } from '../core/i18n';
import { newPinHash, pinHash, pinTooEasy } from '../core/pin';
import { DEVICE_KV } from '../core/store';
import { SessionService } from '../core/session.service';
import { NumberInput, ReadBack, SignaturePad, errorKey } from '../ui/ui';
import { PinPad } from './lock.page';

type Mode =
  | 'home'
  | 'message'
  | 'pin'
  | 'rate'
  | 'actions'
  | 'jobs'
  | 'job_confirm'
  | 'saved'
  | 'record'
  | 'mgr_who'
  | 'mgr_pin'
  | 'mgr_menu'
  | 'add_name'
  | 'add_rate'
  | 'add_rate_other'
  | 'add_readback'
  | 'new_pin'
  | 'new_pin2'
  | 'reset_pick'
  | 'signout';

const MAX_TRIES = 5;
const LOCKOUT_MS = 5 * 60_000;
/** Back to the list of names after this long without a tap, so the next person starts fresh. */
const IDLE_MS = 60_000;
/** On a loader's own screen, back to the names sooner so the next loader isn't kept waiting. */
const ACTIONS_IDLE_MS = 20_000;
const SAVED_MS = 4_000;
const RECORD_MS = 20_000;

const TAP_LABEL: Record<TimeType, Key> = { in: 'tab.in', lunch: 'tab.lunch', break: 'tab.break', back: 'tab.back', out: 'tab.out' };

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
}

/**
 * The shared tablet at the site. Loaders tap their name, then Time in, Lunch,
 * Short break, Back to work, Loading done or Time out. Their own PIN is asked
 * at Time in and Time out (and for My record and Loading done); Lunch, Short
 * break and Back to work are one tap on the name (Jomz: "PIN in and out only").
 * Lunch and breaks are plain entries: no timer, no limits. My record shows
 * their week in big text and closes by itself. The manager (or an owner) uses
 * their own tablet PIN to add a loader or reset a loader's PIN. Everything is
 * saved on the tablet first and sent when there is signal.
 */
@Component({
  selector: 'app-tablet',
  imports: [TPipe, PinPad, SignaturePad, NumberInput, ReadBack],
  template: `
    <main class="page tablet wide" (pointerdown)="touch()">
      @switch (mode()) {
        @case ('home') {
          <p class="clock">{{ clock() }}</p>
          <p class="today">{{ today() }}</p>
          <div class="langs">
            @for (l of langs; track l.id) {
              <button type="button" class="chip" [class.on]="i18n.lang() === l.id" (click)="i18n.setLang(l.id)">{{ l.label }}</button>
            }
          </div>
          <p class="q-text center">{{ 'tab.tap_name' | t }}</p>
          <div class="loader-grid">
            @for (l of loaders(); track l.worker.id) {
              <button type="button" class="loader-tile" [class.working]="l.status !== 'off'" (click)="pickLoader(l.worker)">
                <span class="initials">{{ l.initials }}</span>
                <span>{{ l.worker.name }}</span>
                <small>{{ l.statusText }}</small>
              </button>
            } @empty {
              <p>{{ 'tab.no_loaders' | t }}</p>
            }
          </div>
          <p class="who center">
            @if (books.outbox().length) {
              <span class="pending">{{ 'home.pending' | t: { n: books.outbox().length } }}</span>
            } @else if (books.lastSync()) {
              <span>{{ 'home.updated' | t: { time: lastSync() } }}</span>
            }
            @if (!books.online()) {
              <span class="offline">{{ 'home.offline' | t }}</span>
            }
          </p>
          <button type="button" class="btn big manager-link" (click)="go('mgr_who')">{{ 'tab.manager' | t }}</button>
        }

        @case ('message') {
          <p class="sentence">{{ message() }}</p>
          <button type="button" class="btn primary big" (click)="home()">{{ 'common.ok' | t }}</button>
        }

        @case ('pin') {
          <app-pin-pad [label]="'tab.enter_pin' | t: { name: loader()?.name ?? '' }" [disabled]="checking()" (done)="checkLoaderPin($event)" />
          @if (error()) {
            <p class="error center">{{ error() }}</p>
          }
          <button type="button" class="btn big" (click)="home()">{{ 'common.back' | t }}</button>
        }

        @case ('rate') {
          <section class="terms">
            <p>{{ rateText() }}</p>
          </section>
          <app-signature [label]="'workers.sign' | t: { name: loader()?.name ?? '' }" (signed)="signature.set($event)" />
          @if (error()) {
            <p class="error">{{ error() }}</p>
          }
          <button type="button" class="btn yes big" [disabled]="!signature() || busy()" (click)="acceptRate()">{{ 'workers.accept_save' | t }}</button>
          <button type="button" class="btn big" (click)="home()">{{ 'common.back' | t }}</button>
        }

        @case ('actions') {
          <h1 class="center">{{ loader()?.name }}</h1>
          <p class="sentence center">{{ statusLine() }}</p>
          @if (todayTimes()) {
            <p class="today-times center">{{ todayTimes() }}</p>
          }
          @if (rateProblem(); as p) {
            <p class="warn">{{ p | t }}</p>
          } @else {
            <!-- The usual next step is the big one; Time in and Time out ask for the PIN. -->
            @for (tap of orderedTaps(); track tap) {
              <button
                type="button"
                class="tap-btn"
                [class]="'tap-btn ' + tap + (tap === mainTap() ? ' main' : ' other')"
                [disabled]="busy()"
                (click)="logTap(tap)"
              >
                {{ tapLabel(tap) | t }}
              </button>
            }
          }
          @if (status() !== 'off') {
            <button type="button" class="btn big" (click)="withPin('jobs')">{{ 'tab.loading_done' | t }}</button>
          }
          <button type="button" class="btn big" (click)="withPin('record')">{{ 'tab.my_record' | t }}</button>
          <button type="button" class="btn big" (click)="home()">{{ 'tab.finished' | t }}</button>
          @if (error()) {
            <p class="error">{{ error() }}</p>
          }
        }

        @case ('jobs') {
          <p class="q-text">{{ 'tab.which_job' | t }}</p>
          @for (j of openJobs(); track j.id) {
            <button type="button" class="pick" (click)="job.set(j); go('job_confirm')">
              <span>{{ jobLabel(j) }}</span>
              <small>{{ jobSub(j) }}</small>
            </button>
          } @empty {
            <p class="warn">{{ 'tab.no_jobs' | t }}</p>
          }
          <button type="button" class="btn big" (click)="go('actions')">{{ 'common.back' | t }}</button>
        }

        @case ('job_confirm') {
          <p class="sentence">{{ 'tab.job_done_q' | t: { job: jobLabel(job()!) } }}</p>
          @if (error()) {
            <p class="error">{{ error() }}</p>
          }
          <div class="yes-no">
            <button type="button" class="btn no" (click)="go('jobs')">{{ 'common.no' | t }}</button>
            <button type="button" class="btn yes" [disabled]="busy()" (click)="loadingDone()">{{ 'common.yes' | t }}</button>
          </div>
        }

        @case ('saved') {
          <p class="saved big">{{ message() }}</p>
          <button type="button" class="btn primary big" (click)="home()">{{ 'common.ok' | t }}</button>
        }

        @case ('record') {
          @if (record(); as r) {
            <h1>{{ 'tab.rec_title' | t: { name: loader()?.name ?? '', from: date(r.weekStart), to: date(r.weekEnd) } }}</h1>
            <dl class="readback record">
              <div class="line"><dt>{{ 'tab.rec_days' | t }}</dt><dd>{{ r.daysWorked }}</dd></div>
              <div class="line"><dt>{{ 'tab.rec_pay' | t }}</dt><dd>{{ pesos(r.earnedCents) }}</dd></div>
              <div class="line"><dt>{{ 'tab.rec_advance' | t }}</dt><dd>{{ pesos(r.advanceOwedCents) }}</dd></div>
              <div class="line"><dt>{{ 'tab.rec_rate' | t }}</dt><dd>{{ r.rateCents != null && r.payType ? rateLabel(r.payType, r.rateCents) : '—' }}</dd></div>
              @for (x of r.extras; track $index) {
                <div class="line"><dt>{{ 'tab.rec_extra' | t: { date: date(x.date) } }}<br /><small>{{ x.reason }}</small></dt><dd>+{{ pesos(x.amountCents) }}</dd></div>
              }
            </dl>
            <p class="hint">{{ 'tab.rec_closes' | t }}</p>
          }
          <button type="button" class="btn primary big" (click)="home()">{{ 'common.ok' | t }}</button>
        }

        @case ('mgr_who') {
          <p class="q-text">{{ 'tab.mgr_who' | t }}</p>
          @for (u of staff(); track u.id) {
            <button type="button" class="pick" (click)="pickStaff(u)">
              <span>{{ u.name }}</span>
              <small>{{ (u.role === 'owner' ? 'role.owner' : 'role.manager') | t }}</small>
            </button>
          }
          <button type="button" class="btn big" (click)="home()">{{ 'common.back' | t }}</button>
        }

        @case ('mgr_pin') {
          <app-pin-pad [label]="'tab.mgr_pin' | t: { name: staffUser()?.name ?? '' }" [disabled]="checking()" (done)="checkStaffPin($event)" />
          @if (error()) {
            <p class="error center">{{ error() }}</p>
          }
          <button type="button" class="btn big" (click)="home()">{{ 'common.back' | t }}</button>
        }

        @case ('mgr_menu') {
          <h1>{{ staffUser()?.name }}</h1>
          <button type="button" class="btn primary big" (click)="startAdd()">{{ 'tab.mgr_add' | t }}</button>
          <button type="button" class="btn big" (click)="go('reset_pick')">{{ 'tab.mgr_reset' | t }}</button>
          <button type="button" class="btn big" (click)="home()">{{ 'tab.finished' | t }}</button>
          <!-- Behind an owner's or the manager's PIN, so loaders can't sign the tablet out. -->
          <button type="button" class="btn small" (click)="error.set(''); go('signout')">{{ 'tab.signout' | t }}</button>
        }

        @case ('signout') {
          <app-readback
            [sentence]="'tab.signout_q' | t"
            [warnings]="signOutWarnings()"
            [error]="error()"
            [yesLabel]="'signout.yes' | t"
            [busy]="busy()"
            (yes)="signOut()"
            (no)="go('mgr_menu')"
          />
        }

        @case ('add_name') {
          <label class="q">
            <span class="q-text">{{ 'common.name' | t }}</span>
            <input class="search" [value]="newName()" (input)="newName.set($any($event.target).value)" />
          </label>
          <button type="button" class="btn primary big" [disabled]="!newName().trim()" (click)="defaultRate() ? go('add_rate') : go('add_rate_other')">{{ 'common.next' | t }}</button>
          <button type="button" class="btn big" (click)="go('mgr_menu')">{{ 'common.back' | t }}</button>
        }

        @case ('add_rate') {
          <p class="q-text">{{ 'workers.rate_day' | t }}</p>
          <button type="button" class="btn primary big" (click)="newRate.set(defaultRate() / 100); go('add_readback')">{{ 'tab.mgr_rate_default' | t: { rate: pesos(defaultRate()) } }}</button>
          <button type="button" class="btn big" (click)="newRate.set(null); go('add_rate_other')">{{ 'tab.mgr_rate_other' | t }}</button>
        }

        @case ('add_rate_other') {
          <app-number [label]="'workers.rate_day' | t" unit="₱" [(value)]="newRate" (enter)="newRate() && go('add_readback')" />
          <button type="button" class="btn primary big" [disabled]="!newRate()" (click)="go('add_readback')">{{ 'common.next' | t }}</button>
        }

        @case ('add_readback') {
          <section class="readback">
            <p class="sentence">{{ 'tab.add_readback' | t: { name: newName().trim(), rate: pesos(newRateCents()) } }}</p>
            @if (rateNeedsOwner()) {
              <p class="warn">{{ 'workers.needs_owner' | t }}</p>
            }
            <p class="q-text">{{ 'common.is_right' | t }}</p>
            <div class="yes-no">
              <button type="button" class="btn no" (click)="go('add_name')">{{ 'common.no' | t }}</button>
              <button type="button" class="btn yes" (click)="go('new_pin')">{{ 'common.yes' | t }}</button>
            </div>
          </section>
        }

        @case ('new_pin') {
          <app-pin-pad [label]="'tab.loader_pick_pin' | t: { name: pinFor() }" (done)="firstPin.set($event); checkNewPin($event)" />
          @if (error()) {
            <p class="error center">{{ error() }}</p>
          }
        }

        @case ('new_pin2') {
          <app-pin-pad [label]="'welcome.pin_again' | t" [disabled]="busy()" (done)="confirmNewPin($event)" />
          @if (error()) {
            <p class="error center">{{ error() }}</p>
          }
        }

        @case ('reset_pick') {
          <p class="q-text">{{ 'ldr.fix_who' | t }}</p>
          @for (l of loaders(); track l.worker.id) {
            @if (!l.worker.removedAt) {
            <button type="button" class="pick" (click)="loader.set(l.worker); go('new_pin')">{{ l.worker.name }}</button>
            }
          }
          <button type="button" class="btn big" (click)="go('mgr_menu')">{{ 'common.back' | t }}</button>
        }
      }
    </main>
  `,
})
export class TabletPage {
  readonly books = inject(BooksService);
  readonly i18n = inject(I18n);
  private kv = inject(DEVICE_KV);
  readonly langs = LANGS;
  readonly pesos = pesos;
  readonly date = date;

  readonly mode = signal<Mode>('home');
  readonly now = signal(new Date().toISOString());
  readonly loader = signal<Worker | null>(null);
  readonly staffUser = signal<AppUser | null>(null);
  readonly job = signal<LoadingJob | null>(null);
  readonly signature = signal<string | null>(null);
  readonly message = signal('');
  readonly error = signal('');
  readonly busy = signal(false);
  readonly checking = signal(false);
  readonly newName = signal('');
  readonly newRate = signal<number | null>(null);
  readonly firstPin = signal('');

  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private autoTimer: ReturnType<typeof setTimeout> | null = null;

  private updates = inject(UpdatesService);
  private session = inject(SessionService);

  readonly signOutWarnings = computed(() => {
    const n = this.books.outbox().length;
    return n ? [this.i18n.t('signout.unsent', { n })] : [];
  });

  /** Send what is waiting, then sign the tablet out and go back to the setup-code screen. */
  async signOut() {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    try {
      await this.books.sync();
      const left = this.books.outbox().length;
      if (left) return this.error.set(this.i18n.t('tab.signout_unsent', { n: left }));
      const r = await this.session.signOut();
      if (!r.ok) return this.error.set(this.i18n.t(errorKey(r.error)));
      this.leave();
    } finally {
      this.busy.set(false);
    }
  }

  /** A full reload, so nothing of the tablet's books stays in memory. Swapped in tests. */
  leave: () => void = () => window.location.assign('/welcome');

  constructor() {
    const clock = setInterval(() => this.now.set(new Date().toISOString()), 15_000);
    // A new version of the app is put in only while the tablet waits on its start screen.
    this.updates.setIdleCheck(() => this.mode() === 'home');
    inject(DestroyRef).onDestroy(() => {
      clearInterval(clock);
      this.clearTimers();
      this.updates.setIdleCheck(null);
    });
  }

  private get state() {
    return this.books.state();
  }

  readonly clock = computed(() => time(this.now()));
  readonly today = computed(() => date(this.now()));
  readonly lastSync = computed(() => (this.books.lastSync() ? dateTime(this.books.lastSync()!) : ''));

  readonly loaders = computed(() => {
    const s = this.books.state();
    const now = this.now();
    return s.worker
      .filter((w) => w.kind === 'loader')
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((worker) => {
        const status = loaderStatus(s, worker.id, now);
        return { worker, status, initials: initials(worker.name), statusText: this.statusText(worker.id, status) };
      })
      // A removed loader is gone from the tablet, unless still on the site and needing to time out.
      .filter((l) => !l.worker.removedAt || l.status !== 'off');
  });

  readonly staff = computed(() => this.books.state().app_user.filter((u) => !u.disabledAt && (u.role === 'owner' || u.role === 'manager')));

  readonly status = computed(() => (this.loader() ? loaderStatus(this.books.state(), this.loader()!.id, this.now()) : 'off'));
  readonly taps = computed(() => NEXT_TAPS[this.status()]);
  readonly statusLine = computed(() => (this.loader() ? this.statusText(this.loader()!.id, this.status()) : ''));
  /** "Time in 7:02 AM · Lunch 12:00 PM · Back to work 12:45 PM": what is already saved today. */
  readonly todayTimes = computed(() => {
    const w = this.loader();
    if (!w) return '';
    const logs = logsOn(this.books.state(), w.id, manilaDate(this.now()));
    if (!logs.length) return '';
    return logs.map((l) => `${this.i18n.t(TAP_LABEL[l.type])} ${time(l.at)}`).join(' · ');
  });
  /** The usual next step: Lunch until lunch is logged, then Time out; Back to work after a break. */
  readonly mainTap = computed<TimeType | null>(() => {
    const taps = this.taps();
    const w = this.loader();
    if (this.status() !== 'working' || !w) return taps[0] ?? null;
    const hadLunch = logsOn(this.books.state(), w.id, manilaDate(this.now())).some((l) => l.type === 'lunch');
    return hadLunch ? 'out' : 'lunch';
  });
  readonly orderedTaps = computed(() => {
    const main = this.mainTap();
    return main ? [main, ...this.taps().filter((t) => t !== main)] : this.taps();
  });
  /** The loader typed their PIN during this visit. */
  private readonly pinOk = signal(false);
  /** What to do once the PIN is in: a tap (Time in or Time out) or a screen. */
  private pendingTap: TimeType | null = null;
  private pendingScreen: 'jobs' | 'record' | null = null;
  readonly record = computed(() => (this.loader() ? myRecord(this.books.state(), this.loader()!.id, this.now()) : null));
  readonly openRateRow = computed<WorkerRate | null>(() => (this.loader() ? openRate(this.books.state(), this.loader()!.id) : null));

  /** Time in needs an accepted rate; say why it is not there. */
  readonly rateProblem = computed<Key | null>(() => {
    const w = this.loader();
    if (!w || this.status() !== 'off') return null;
    if (acceptedRateAt(this.books.state(), w.id, this.now())) return null;
    return this.openRateRow()?.status === 'pending' ? 'tab.rate_waiting' : 'tab.rate_none';
  });

  readonly rateText = computed(() => {
    const r = this.openRateRow();
    return r ? this.i18n.t(acceptKey(r.payType), { name: this.loader()?.name ?? '', rate: acceptRate(r) }) : '';
  });

  rateLabel(payType: PayType, rateCents: number): string {
    return rateText(this.i18n, { payType, rateCents });
  }

  readonly openJobs = computed(() => {
    const w = this.loader();
    const s = this.books.state();
    const done = new Set(s.loading_job_crew.filter((c) => c.workerId === w?.id).map((c) => c.jobId));
    return tabletJobs(s, this.now()).filter((j) => !done.has(j.id));
  });

  readonly defaultRate = computed(() => setting(this.books.state(), 'default_daily_cents'));
  readonly newRateCents = computed(() => Math.round((this.newRate() ?? 0) * 100));
  readonly rateNeedsOwner = computed(() => this.staffUser()?.role !== 'owner' && this.newRateCents() !== this.defaultRate());
  /** Whose PIN is being picked: the new loader's or the one being reset. */
  readonly pinFor = computed(() => (this.adding() ? this.newName().trim() : (this.loader()?.name ?? '')));
  private readonly adding = signal(false);

  tapLabel(t: TimeType): Key {
    return TAP_LABEL[t];
  }

  statusText(workerId: string, status: string): string {
    const logs = logsOn(this.books.state(), workerId, manilaDate(this.now()));
    const last = logs[logs.length - 1];
    if (status === 'off' || !last) return this.i18n.t('tab.status_off');
    const key: Key = status === 'lunch' ? 'tab.status_lunch' : status === 'break' ? 'tab.status_break' : 'tab.status_working';
    const since = status === 'working' ? (logs.find((l) => l.type === 'in')?.at ?? last.at) : last.at;
    return this.i18n.t(key, { time: time(since) });
  }

  jobLabel(j: LoadingJob): string {
    return j.deliveryId ? this.i18n.t('tab.job_truck', { name: j.description }) : j.description;
  }

  jobSub(j: LoadingJob): string {
    return [date(j.date), j.targetKg ? `${j.targetKg} kg` : '', j.sacks ? `${j.sacks} sacks` : ''].filter(Boolean).join(' · ');
  }

  // ---- timers -------------------------------------------------------------

  private clearTimers() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (this.autoTimer) clearTimeout(this.autoTimer);
    this.idleTimer = this.autoTimer = null;
  }

  /** Any tap keeps the screen open; a minute without one goes back to the names. */
  touch() {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (this.mode() !== 'home') this.idleTimer = setTimeout(() => this.home(), this.mode() === 'actions' ? ACTIONS_IDLE_MS : IDLE_MS);
  }

  go(mode: Mode) {
    this.error.set('');
    this.mode.set(mode);
    this.touch();
  }

  home() {
    this.clearTimers();
    this.loader.set(null);
    this.staffUser.set(null);
    this.job.set(null);
    this.signature.set(null);
    this.error.set('');
    this.message.set('');
    this.newName.set('');
    this.newRate.set(null);
    this.firstPin.set('');
    this.adding.set(false);
    this.pinOk.set(false);
    this.pendingTap = null;
    this.pendingScreen = null;
    this.now.set(new Date().toISOString());
    this.mode.set('home');
    this.updates.idleNow();
  }

  private closeAfter(ms: number) {
    if (this.autoTimer) clearTimeout(this.autoTimer);
    this.autoTimer = setTimeout(() => this.home(), ms);
  }

  private show(text: string) {
    this.message.set(text);
    this.go('message');
  }

  // ---- PINs with a lockout per person, kept on the tablet ---------------------

  private async tries(id: string): Promise<{ wrong: number; until: number }> {
    return (await this.kv.get<{ wrong: number; until: number }>(`tabletTries:${id}`)) ?? { wrong: 0, until: 0 };
  }

  private async verify(id: string, pin: string): Promise<boolean> {
    const t = await this.tries(id);
    if (t.until > Date.now()) {
      this.error.set(this.i18n.t('tab.locked', { min: Math.ceil((t.until - Date.now()) / 60000) }));
      return false;
    }
    const row = this.books.state().pin.find((p) => p.id === id);
    this.checking.set(true);
    const ok = !!row && (await pinHash(pin, row.salt)) === row.hash;
    this.checking.set(false);
    if (ok) {
      await this.kv.set(`tabletTries:${id}`, { wrong: 0, until: 0 });
      return true;
    }
    const wrong = t.wrong + 1;
    if (wrong >= MAX_TRIES) {
      await this.kv.set(`tabletTries:${id}`, { wrong: 0, until: Date.now() + LOCKOUT_MS });
      this.error.set(this.i18n.t('tab.locked', { min: LOCKOUT_MS / 60000 }));
    } else {
      await this.kv.set(`tabletTries:${id}`, { wrong, until: 0 });
      this.error.set(this.i18n.t('tab.wrong_pin', { n: MAX_TRIES - wrong }));
    }
    return false;
  }

  // ---- loaders --------------------------------------------------------------

  pickLoader(w: Worker) {
    this.loader.set(w);
    if (!this.books.state().pin.some((p) => p.id === w.id)) return this.show(this.i18n.t('tab.not_set_up', { name: w.name }));
    // The PIN is asked at Time in and Time out (and for My record or Loading done).
    // A loader already on the site goes straight to Lunch, Short break or Back to work.
    const status = loaderStatus(this.books.state(), w.id, new Date().toISOString());
    if (status !== 'off' && this.openRateRow()?.status !== 'offered') return this.go('actions');
    this.go('pin');
  }

  /** Open a screen that needs the loader's PIN, asking for it first if not typed yet. */
  withPin(screen: 'jobs' | 'record') {
    if (this.pinOk()) return screen === 'record' ? this.openRecord() : this.go('jobs');
    this.pendingScreen = screen;
    this.go('pin');
  }

  async checkLoaderPin(pin: string) {
    const w = this.loader();
    if (!w || !(await this.verify(w.id, pin))) return;
    this.pinOk.set(true);
    if (this.openRateRow()?.status === 'offered') return this.go('rate');
    const tap = this.pendingTap;
    const screen = this.pendingScreen;
    this.pendingTap = this.pendingScreen = null;
    if (tap) return this.logTap(tap);
    if (screen) return screen === 'record' ? this.openRecord() : this.go('jobs');
    this.go('actions');
  }

  async acceptRate() {
    const r = this.openRateRow();
    if (!r) return;
    this.busy.set(true);
    const res = await this.books.submit('accept_rate', { rateId: r.id, signature: this.signature() });
    this.busy.set(false);
    if (!res.ok) return this.error.set(this.i18n.t(errorKey(res.error)));
    this.signature.set(null);
    this.now.set(new Date().toISOString());
    this.go('actions');
  }

  async logTap(type: TimeType) {
    const w = this.loader();
    if (!w) return;
    // Time in and Time out decide the pay, so they need the loader's own PIN.
    if ((type === 'in' || type === 'out') && !this.pinOk()) {
      this.pendingTap = type;
      return this.go('pin');
    }
    this.busy.set(true);
    const res = await this.books.submit('time_log', { workerId: w.id, type });
    this.busy.set(false);
    if (!res.ok) return this.error.set(this.i18n.t(errorKey(res.error)));
    const at = new Date().toISOString();
    this.message.set(this.i18n.t('tab.saved', { what: this.i18n.t(TAP_LABEL[type]), time: time(at), name: w.name }));
    this.go('saved');
    this.closeAfter(SAVED_MS);
  }

  async loadingDone() {
    const w = this.loader();
    const j = this.job();
    if (!w || !j) return;
    this.busy.set(true);
    const res = await this.books.submit('loading_done', { workerId: w.id, jobId: j.id });
    this.busy.set(false);
    if (!res.ok) return this.error.set(this.i18n.t(errorKey(res.error)));
    this.message.set(this.i18n.t('tab.saved', { what: this.jobLabel(j), time: time(new Date().toISOString()), name: w.name }));
    this.go('saved');
    this.closeAfter(SAVED_MS);
  }

  openRecord() {
    this.now.set(new Date().toISOString());
    this.go('record');
    this.closeAfter(RECORD_MS);
  }

  // ---- manager screens --------------------------------------------------------

  async pickStaff(u: AppUser) {
    this.staffUser.set(u);
    const hasPin = () => this.books.state().pin.some((p) => p.id === u.id && p.kind === 'staff');
    // A tablet PIN set on a phone a moment ago may not have reached this tablet yet: look once more first.
    if (!hasPin()) {
      this.checking.set(true);
      try {
        await this.books.sync();
      } catch {
        /* offline: answer from what the tablet has */
      } finally {
        this.checking.set(false);
      }
    }
    if (!hasPin()) return this.show(this.i18n.t('tab.mgr_no_pin', { name: u.name }));
    this.go('mgr_pin');
  }

  async checkStaffPin(pin: string) {
    const u = this.staffUser();
    if (u && (await this.verify(u.id, pin))) this.go('mgr_menu');
  }

  startAdd() {
    this.adding.set(true);
    this.loader.set(null);
    this.newName.set('');
    this.newRate.set(null);
    this.go('add_name');
  }

  checkNewPin(pin: string) {
    if (pinTooEasy(pin)) {
      this.error.set(this.i18n.t('pin.too_easy'));
      return;
    }
    this.go('new_pin2');
  }

  async confirmNewPin(pin: string) {
    if (pin !== this.firstPin()) {
      this.error.set(this.i18n.t('welcome.pin_mismatch'));
      this.mode.set('new_pin');
      return;
    }
    const staff = this.staffUser();
    if (!staff) return this.home();
    this.busy.set(true);
    let workerId = this.loader()?.id ?? null;
    let name = this.loader()?.name ?? '';
    if (this.adding()) {
      name = this.newName().trim();
      const added = await this.books.submit('add_worker', {
        staffId: staff.id,
        name,
        kind: 'loader',
        ...(this.newRateCents() !== this.defaultRate() ? { rateCents: this.newRateCents() } : {}),
      });
      if (!added.ok) {
        this.busy.set(false);
        return this.error.set(this.i18n.t(errorKey(added.error)));
      }
      workerId = added.id;
    }
    const { salt, hash } = await newPinHash(pin);
    const res = await this.books.submit('set_pin', { kind: 'loader', staffId: staff.id, workerId, salt, hash });
    this.busy.set(false);
    if (!res.ok) return this.error.set(this.i18n.t(errorKey(res.error)));
    await this.kv.set(`tabletTries:${workerId}`, { wrong: 0, until: 0 });
    if (this.adding()) {
      // The new loader accepts the rate now, with the manager there, if it is the usual one.
      const w = this.books.state().worker.find((x) => x.id === workerId) ?? null;
      this.adding.set(false);
      this.loader.set(w);
      if (w && this.openRateRow()?.status === 'offered') return this.go('rate');
      return this.show(this.i18n.t('tab.mgr_added', { name }));
    }
    this.show(this.i18n.t('tab.pin_reset_done', { name }));
  }
}
