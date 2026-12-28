import { Injectable, inject } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { SwUpdate, type VersionEvent } from '@angular/service-worker';

/** Screens where nothing is being typed, so a reload loses nothing. */
const SAFE_PATHS = ['/', '/more'];
/**
 * Never reload here: a phone is being set up, or someone is typing their PIN.
 * A reload on the PIN screen threw away the PIN being typed, so it had to be
 * typed twice. The update goes in right after, on the home screen.
 */
const NEVER_PATHS = ['/welcome', '/lock'];
/** While the app is starting, a new version is put in at once. */
const START_WINDOW_MS = 15_000;

/**
 * Makes a new deploy reach every phone on its next open, without clearing
 * caches by hand. The service worker keeps the app working offline, but on
 * its own it keeps showing the old version until every tab is closed, which
 * on an iPhone home-screen app can be days. So: check for a new version when
 * the app starts and each time it comes back to the front; when one is
 * ready, switch to it at once if the app has just opened, or else at the
 * next safe moment (back on the home screen, or the next time the app comes
 * to the front). Unsent entries live in IndexedDB and survive the reload.
 */
@Injectable({ providedIn: 'root' })
export class UpdatesService {
  private sw = inject(SwUpdate, { optional: true });
  private router = inject(Router);
  private started = Date.now();
  private pending = false;
  private reloading = false;
  /** A screen with steps of its own (the site tablet) says when it is idle. */
  private idleCheck: (() => boolean) | null = null;
  /** Swapped in tests. */
  reload: () => void = () => document.location.reload();
  now: () => number = () => Date.now();

  start(): void {
    if (!this.sw?.isEnabled) return;
    const sw = this.sw;
    this.started = this.now();
    sw.versionUpdates.subscribe((e) => void this.onEvent(e));
    sw.unrecoverable.subscribe(() => this.doReload());
    this.router.events.subscribe((e) => {
      if (e instanceof NavigationEnd && this.pending && this.safePath(e.urlAfterRedirects)) this.doReload();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState !== 'visible') return;
      if (this.pending) this.doReload();
      else void this.check();
    });
    void this.check();
  }

  async check(): Promise<void> {
    try {
      await this.sw?.checkForUpdate();
    } catch {
      /* offline: try again next time */
    }
  }

  async onEvent(e: VersionEvent): Promise<void> {
    if (e.type !== 'VERSION_READY') return;
    try {
      await this.sw?.activateUpdate();
    } catch {
      /* the page reload below still loads the new version */
    }
    this.pending = true;
    if (this.now() - this.started < START_WINDOW_MS || this.safePath(this.router.url)) this.doReload();
  }

  /**
   * The Update button in Settings: look now, and if a newer version is on the
   * server, switch to it straight away. Says what it found otherwise.
   */
  async updateNow(): Promise<'reloading' | 'newest' | 'offline' | 'unavailable'> {
    if (!this.sw?.isEnabled) return 'unavailable';
    let found: boolean;
    try {
      found = await this.sw.checkForUpdate();
    } catch {
      return 'offline';
    }
    if (!found) return 'newest';
    try {
      await this.sw.activateUpdate();
    } catch {
      /* the reload below still loads the new version */
    }
    this.reloading = true;
    this.reload();
    return 'reloading';
  }

  /** The site tablet registers whether it is on its idle start screen. */
  setIdleCheck(fn: (() => boolean) | null): void {
    this.idleCheck = fn;
  }

  /** Called by a screen when it goes back to idle: put in a waiting update now. */
  idleNow(): void {
    if (this.pending) this.doReload();
  }

  private path(url: string): string {
    return url.split(/[?#]/)[0] || '/';
  }

  private safePath(url: string): boolean {
    if (this.idleCheck) return this.idleCheck();
    return SAFE_PATHS.includes(this.path(url));
  }

  private doReload(): void {
    if (this.reloading || NEVER_PATHS.includes(this.path(this.router.url))) return;
    if (this.idleCheck && !this.idleCheck()) return;
    this.reloading = true;
    this.reload();
  }
}
