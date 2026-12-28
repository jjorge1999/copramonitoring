import { Injectable, signal } from '@angular/core';

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type InstallWay = 'installed' | 'prompt' | 'ios' | 'android' | 'other';

/** Where the Android app file is served from (built by the Android APK workflow). */
export const APK_URL = '/copra.apk';

/**
 * Putting the app on the home screen. Android's Chrome offers its own install
 * prompt, which is caught at start and shown behind our "Install the app"
 * button. iPhone and iPad have no prompt, so we show the Share → Add to Home
 * Screen steps instead. Once the app runs from the home screen, nothing shows.
 */
@Injectable({ providedIn: 'root' })
export class InstallService {
  private event: InstallPromptEvent | null = null;
  readonly canPrompt = signal(false);
  readonly installed = signal(false);
  /** True once the site actually serves the Android app file (not the app page in its place). */
  readonly apkReady = signal(false);

  constructor() {
    if (typeof window === 'undefined') return;
    this.installed.set(isStandalone());
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.event = e as InstallPromptEvent;
      this.canPrompt.set(true);
    });
    void this.checkApk();
    window.addEventListener('appinstalled', () => {
      this.installed.set(true);
      this.canPrompt.set(false);
    });
  }

  /** The site falls back to the app page for a missing file, so look at what kind of file comes back. */
  async checkApk(): Promise<void> {
    try {
      const r = await fetch(APK_URL, { method: 'HEAD', cache: 'no-store' });
      const type = r.headers.get('content-type') ?? '';
      this.apkReady.set(r.ok && !type.includes('text/html'));
    } catch {
      this.apkReady.set(false);
    }
  }

  way(ua = navigator.userAgent): InstallWay {
    if (this.installed()) return 'installed';
    if (this.canPrompt()) return 'prompt';
    if (isIos(ua)) return 'ios';
    if (/Android/i.test(ua)) return 'android';
    return 'other';
  }

  isAndroid(ua = navigator.userAgent): boolean {
    return /Android/i.test(ua);
  }

  async prompt(): Promise<boolean> {
    if (!this.event) return false;
    await this.event.prompt();
    const { outcome } = await this.event.userChoice;
    this.event = null;
    this.canPrompt.set(false);
    return outcome === 'accepted';
  }
}

export function isIos(ua: string): boolean {
  // iPadOS reports itself as a Mac, but has touch.
  return /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1);
}

function isStandalone(): boolean {
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
}
