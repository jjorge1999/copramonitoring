import { Injectable, computed, signal } from '@angular/core';
import type { Role } from '@copra/core';
import { environment } from '../../environments/environment';
import { kv } from './store';
import { b64url, fromB64url, pinHash } from './pin';

export interface Me {
  id: string;
  name: string;
  role: Role;
  deviceCode: string;
}

interface Device {
  token: string;
  me: Me;
}

interface LockSettings {
  salt: string;
  hash: string;
  /** WebAuthn credential id (base64url) for fingerprint or face unlock on this phone. */
  credentialId: string | null;
}

interface LockState {
  wrongTries: number;
  lockedUntil: number;
}

const MAX_TRIES = 5;
const LOCKOUT_MS = 5 * 60_000;

/**
 * When this phone asks for the PIN or fingerprint again. Picked per phone in
 * Settings. 'day' is the default: the phone stays open across app opens
 * until it has not been used for 12 hours, and asks at least once a week.
 */
export type LockAfter = 'open' | 'short' | 'day';
export const LOCK_AFTER: readonly LockAfter[] = ['day', 'short', 'open'];
export const DEFAULT_LOCK_AFTER: LockAfter = 'day';
const IDLE_MS: Record<LockAfter, number> = { open: 0, short: 3 * 60_000, day: 12 * 3600_000 };
/** However the phone is used, it asks again after this long. */
export const MAX_UNLOCKED_MS = 7 * 24 * 3600_000;
/** How often "last used" is written to the phone's storage while the app is in use. */
const SEEN_WRITE_MS = 30_000;

/** When the PIN or fingerprint last opened the app, and when the app was last used. */
export interface UnlockRecord {
  at: number;
  seen: number;
}

/** Whether a saved unlock still opens the app now, without asking for the PIN. */
export function stillUnlocked(rec: UnlockRecord | null | undefined, now: number, lockAfter: LockAfter): boolean {
  if (!rec || lockAfter === 'open') return false;
  if (rec.at > now || rec.seen > now) return false; // clock moved back: ask again
  return now - rec.seen <= IDLE_MS[lockAfter] && now - rec.at <= MAX_UNLOCKED_MS;
}

/**
 * Who is using this phone, and the screen lock.
 *
 * Jomz sets each phone up once with a setup code; the server gives the phone
 * a long secret token, which is what lets it read and write the books. The
 * 4-digit PIN (or the phone's fingerprint or face) is a screen lock on top,
 * checked on the phone, so it works without signal.
 */
@Injectable({ providedIn: 'root' })
export class SessionService {
  readonly ready = signal(false);
  private readyResolve!: () => void;
  /**
   * Resolves once the phone's saved setup and PIN have been read. The router's
   * first navigation starts before that, so its guards wait for this; without
   * it a set-up phone looked new on every app open and was sent to "Pick a PIN".
   */
  readonly whenReady: Promise<void> = new Promise((r) => (this.readyResolve = r));
  readonly device = signal<Device | null>(null);
  readonly hasPin = signal(false);
  readonly hasFingerprint = signal(false);
  readonly unlocked = signal(false);
  readonly lockAfter = signal<LockAfter>(DEFAULT_LOCK_AFTER);
  readonly me = computed(() => this.device()?.me ?? null);
  readonly isOwner = computed(() => this.me()?.role === 'owner');
  readonly isSite = computed(() => this.me()?.role === 'site');

  private lock: LockSettings | null = null;
  private record: UnlockRecord | null = null;
  private seenWritten = 0;

  async init(): Promise<void> {
    this.device.set((await kv.get<Device>('device')) ?? null);
    this.lock = (await kv.get<LockSettings>('lock')) ?? null;
    this.hasPin.set(!!this.lock);
    this.hasFingerprint.set(!!this.lock?.credentialId);
    const saved = await kv.get<LockAfter>('lockAfter');
    this.lockAfter.set(saved && LOCK_AFTER.includes(saved) ? saved : DEFAULT_LOCK_AFTER);
    // Stay open across app opens while the saved unlock is still good.
    this.record = (await kv.get<UnlockRecord>('unlock')) ?? null;
    if (this.lock && this.device() && stillUnlocked(this.record, Date.now(), this.lockAfter())) {
      this.unlocked.set(true);
      void this.markSeen(true);
    } else if (this.record) {
      await this.forgetUnlock();
    }
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') void this.markSeen(true);
      else this.recheck();
    });
    for (const ev of ['pointerdown', 'keydown'] as const) document.addEventListener(ev, () => void this.markSeen(false), { passive: true });
    this.ready.set(true);
    this.readyResolve();
  }

  /** On coming back to the app: lock if it has been away too long. */
  recheck(now = Date.now()): void {
    if (this.unlocked() && !stillUnlocked(this.record, now, this.lockAfter())) this.lockNow();
  }

  /** Note that the app is in use, so the idle time starts again. */
  private async markSeen(force: boolean): Promise<void> {
    if (!this.unlocked() || !this.record) return;
    const now = Date.now();
    this.record = { ...this.record, seen: Math.max(this.record.seen, now) };
    if (force || now - this.seenWritten > SEEN_WRITE_MS) {
      this.seenWritten = now;
      await kv.set('unlock', this.record);
    }
  }

  private async rememberUnlock(): Promise<void> {
    const now = Date.now();
    this.record = { at: now, seen: now };
    this.seenWritten = now;
    this.unlocked.set(true);
    if (this.lockAfter() !== 'open') await kv.set('unlock', this.record);
  }

  private async forgetUnlock(): Promise<void> {
    this.record = null;
    await kv.del('unlock');
  }

  /** Change when this phone asks for the PIN again. */
  async setLockAfter(v: LockAfter): Promise<void> {
    this.lockAfter.set(v);
    await kv.set('lockAfter', v);
    if (v === 'open') await this.forgetUnlock();
    else if (this.unlocked()) await this.rememberUnlock();
  }

  /** The server no longer accepts this phone (Jomz removed it): ask for the PIN again at once. */
  deviceRemoved(): void {
    this.lockNow();
  }

  token(): string | null {
    return this.device()?.token ?? null;
  }

  async enroll(code: string, deviceName: string): Promise<{ ok: true } | { ok: false; error: string }> {
    let res: Response;
    try {
      res = await fetch(`${environment.apiBase}/api/enroll`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code, deviceName }),
      });
    } catch {
      return { ok: false, error: 'offline' };
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, error: data.error ?? 'server_error' };
    const device: Device = { token: data.token, me: { ...data.user, deviceCode: data.deviceCode } };
    await kv.set('device', device);
    this.device.set(device);
    return { ok: true };
  }

  /** The server may rename a person or change a role; keep the local copy in step. */
  async updateMe(me: Me): Promise<void> {
    const d = this.device();
    if (!d || JSON.stringify(d.me) === JSON.stringify(me)) return;
    const next = { ...d, me };
    await kv.set('device', next);
    this.device.set(next);
  }

  async setPin(pin: string): Promise<void> {
    const salt = b64url(crypto.getRandomValues(new Uint8Array(16)));
    this.lock = { salt, hash: await pinHash(pin, salt), credentialId: this.lock?.credentialId ?? null };
    await kv.set('lock', this.lock);
    await kv.set('lockState', { wrongTries: 0, lockedUntil: 0 } satisfies LockState);
    this.hasPin.set(true);
    await this.rememberUnlock();
  }

  /** Returns 'ok', 'wrong' (with tries left) or 'locked' (with ms to wait). */
  async checkPin(pin: string): Promise<{ result: 'ok' } | { result: 'wrong'; triesLeft: number } | { result: 'locked'; waitMs: number }> {
    const state = (await kv.get<LockState>('lockState')) ?? { wrongTries: 0, lockedUntil: 0 };
    if (state.lockedUntil > Date.now()) return { result: 'locked', waitMs: state.lockedUntil - Date.now() };
    if (this.lock && (await pinHash(pin, this.lock.salt)) === this.lock.hash) {
      await kv.set('lockState', { wrongTries: 0, lockedUntil: 0 });
      await this.rememberUnlock();
      return { result: 'ok' };
    }
    const wrongTries = state.wrongTries + 1;
    if (wrongTries >= MAX_TRIES) {
      await kv.set('lockState', { wrongTries: 0, lockedUntil: Date.now() + LOCKOUT_MS });
      return { result: 'locked', waitMs: LOCKOUT_MS };
    }
    await kv.set('lockState', { wrongTries, lockedUntil: 0 });
    return { result: 'wrong', triesLeft: MAX_TRIES - wrongTries };
  }

  fingerprintSupported(): boolean {
    return typeof window !== 'undefined' && 'PublicKeyCredential' in window && !!navigator.credentials;
  }

  /** Register the phone's own fingerprint or face lock for this app. */
  async addFingerprint(): Promise<boolean> {
    const me = this.me();
    if (!me || !this.lock || !this.fingerprintSupported()) return false;
    try {
      const cred = (await navigator.credentials.create({
        publicKey: {
          challenge: crypto.getRandomValues(new Uint8Array(32)),
          rp: { name: 'Copra' },
          user: { id: crypto.getRandomValues(new Uint8Array(16)), name: me.name, displayName: me.name },
          pubKeyCredParams: [
            { type: 'public-key', alg: -7 },
            { type: 'public-key', alg: -257 },
          ],
          authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
          timeout: 60_000,
        },
      })) as PublicKeyCredential | null;
      if (!cred) return false;
      this.lock = { ...this.lock, credentialId: b64url(cred.rawId) };
      await kv.set('lock', this.lock);
      this.hasFingerprint.set(true);
      return true;
    } catch {
      return false;
    }
  }

  async unlockWithFingerprint(): Promise<boolean> {
    if (!this.lock?.credentialId) return false;
    try {
      const got = await navigator.credentials.get({
        publicKey: {
          challenge: crypto.getRandomValues(new Uint8Array(32)),
          allowCredentials: [{ type: 'public-key', id: fromB64url(this.lock.credentialId) }],
          userVerification: 'required',
          timeout: 60_000,
        },
      });
      if (got) await this.rememberUnlock();
      return !!got;
    } catch {
      return false;
    }
  }

  /**
   * Sign this phone out so another person can set it up: the server stops
   * accepting its token, and everything kept on the phone is cleared.
   * The caller makes sure no entries are still waiting to be sent.
   */
  async signOut(): Promise<{ ok: true } | { ok: false; error: string }> {
    const token = this.token();
    if (token) {
      let res: Response;
      try {
        res = await fetch(`${environment.apiBase}/api/sign-out`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
      } catch {
        return { ok: false, error: 'offline' };
      }
      // 401: the phone was already removed, so there is nothing left to end on the server.
      if (!res.ok && res.status !== 401) return { ok: false, error: 'server_error' };
    }
    await kv.clear();
    this.device.set(null);
    this.lock = null;
    this.record = null;
    this.hasPin.set(false);
    this.hasFingerprint.set(false);
    this.unlocked.set(false);
    return { ok: true };
  }

  lockNow(): void {
    this.unlocked.set(false);
    void this.forgetUnlock();
  }

  /** The next ticket number for this phone, e.g. D2-000154. Numbers never repeat on a phone. */
  async nextTicket(): Promise<string> {
    const n = ((await kv.get<number>('ticketSeq')) ?? 0) + 1;
    await kv.set('ticketSeq', n);
    return `${this.me()!.deviceCode}-${String(n).padStart(6, '0')}`;
  }
}
