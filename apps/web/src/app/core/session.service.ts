import { Injectable, computed, signal } from '@angular/core';
import type { Role } from '@copra/core';
import { environment } from '../../environments/environment';
import { kv } from './store';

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

const PIN_ITERATIONS = 150_000;
const MAX_TRIES = 5;
const LOCKOUT_MS = 5 * 60_000;
/** Ask for the PIN or fingerprint again after this long away from the app. */
const IDLE_MS = 3 * 60_000;

function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const a = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const b of a) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pinHash(pin: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromB64url(salt), iterations: PIN_ITERATIONS }, key, 256);
  return b64url(bits);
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
  readonly device = signal<Device | null>(null);
  readonly hasPin = signal(false);
  readonly hasFingerprint = signal(false);
  readonly unlocked = signal(false);
  readonly me = computed(() => this.device()?.me ?? null);
  readonly isOwner = computed(() => this.me()?.role === 'owner');

  private lock: LockSettings | null = null;
  private hiddenAt = 0;

  async init(): Promise<void> {
    this.device.set((await kv.get<Device>('device')) ?? null);
    this.lock = (await kv.get<LockSettings>('lock')) ?? null;
    this.hasPin.set(!!this.lock);
    this.hasFingerprint.set(!!this.lock?.credentialId);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') this.hiddenAt = Date.now();
      else if (this.hiddenAt && Date.now() - this.hiddenAt > IDLE_MS) this.unlocked.set(false);
    });
    this.ready.set(true);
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
    this.unlocked.set(true);
  }

  /** Returns 'ok', 'wrong' (with tries left) or 'locked' (with ms to wait). */
  async checkPin(pin: string): Promise<{ result: 'ok' } | { result: 'wrong'; triesLeft: number } | { result: 'locked'; waitMs: number }> {
    const state = (await kv.get<LockState>('lockState')) ?? { wrongTries: 0, lockedUntil: 0 };
    if (state.lockedUntil > Date.now()) return { result: 'locked', waitMs: state.lockedUntil - Date.now() };
    if (this.lock && (await pinHash(pin, this.lock.salt)) === this.lock.hash) {
      await kv.set('lockState', { wrongTries: 0, lockedUntil: 0 });
      this.unlocked.set(true);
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
      if (got) this.unlocked.set(true);
      return !!got;
    } catch {
      return false;
    }
  }

  lockNow(): void {
    this.unlocked.set(false);
  }

  /** The next ticket number for this phone, e.g. D2-000154. Numbers never repeat on a phone. */
  async nextTicket(): Promise<string> {
    const n = ((await kv.get<number>('ticketSeq')) ?? 0) + 1;
    await kv.set('ticketSeq', n);
    return `${this.me()!.deviceCode}-${String(n).padStart(6, '0')}`;
  }
}
