import { Injectable, computed, inject, signal } from '@angular/core';
import { applyChanges, applyCommand, emptyState, type CommandEnvelope, type CommandType, type ErrorCode, type State } from '@copra/core';
import { environment } from '../../environments/environment';
import { SessionService, type Me } from './session.service';
import { kv } from './store';

export interface Problem {
  command: CommandEnvelope;
  error: string;
}

const SYNC_EVERY_MS = 30_000;
/** The same entry again this soon is a double tap, not a second entry. */
const DOUBLE_TAP_MS = 3_000;

/**
 * The books on this phone.
 *
 * `serverState` is the last copy from the server. Entries made on the phone go
 * into an outbox and are applied on top with the same rules the server uses,
 * so they show at once even without signal. When the phone is online the
 * outbox is sent, and the server's answer replaces the local copy.
 */
@Injectable({ providedIn: 'root' })
export class BooksService {
  private session = inject(SessionService);

  readonly serverState = signal<State>(emptyState());
  readonly outbox = signal<CommandEnvelope[]>([]);
  readonly problems = signal<Problem[]>([]);
  readonly lastSync = signal<string | null>(null);
  readonly syncing = signal(false);
  readonly online = signal(typeof navigator === 'undefined' ? true : navigator.onLine);

  /** What every screen shows: the server's books plus entries not yet sent. */
  readonly state = computed(() => {
    const me = this.session.me();
    let s = this.serverState();
    if (!me) return s;
    for (const cmd of this.outbox()) {
      const r = applyCommand(s, cmd, { userId: me.id, role: me.role, deviceCode: me.deviceCode }, null);
      if (r.ok) s = applyChanges(s, r.changes);
    }
    return s;
  });

  private timer: ReturnType<typeof setInterval> | null = null;
  /** Set when an entry is made while a sync is running, so it is sent right after, not 30 seconds later. */
  private syncAgain = false;
  private lastSubmit: { key: string; at: number; id: string } | null = null;

  async init(): Promise<void> {
    this.serverState.set((await kv.get<State>('state')) ?? emptyState());
    this.outbox.set((await kv.get<CommandEnvelope[]>('outbox')) ?? []);
    this.problems.set((await kv.get<Problem[]>('problems')) ?? []);
    this.lastSync.set((await kv.get<string>('lastSync')) ?? null);
    window.addEventListener('online', () => {
      this.online.set(true);
      void this.sync();
    });
    window.addEventListener('offline', () => this.online.set(false));
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void this.sync();
    });
    this.timer ??= setInterval(() => void this.sync(), SYNC_EVERY_MS);
    void this.sync();
  }

  /**
   * Record an entry. Checks it with the same rules as the server first, so a
   * mistake is caught on the spot. Returns the new command id.
   */
  async submit(type: CommandType, payload: Record<string, unknown>): Promise<{ ok: true; id: string } | { ok: false; error: ErrorCode | string }> {
    const me = this.session.me();
    if (!me) return { ok: false, error: 'not_allowed' };
    // A second tap on Yes before the screen moves on would record the entry twice (two cash-ins,
    // two price changes). The same entry within a few seconds is the same tap.
    const key = `${me.id}|${type}|${JSON.stringify(payload)}`;
    const nowMs = Date.now();
    if (this.lastSubmit && this.lastSubmit.key === key && nowMs - this.lastSubmit.at < DOUBLE_TAP_MS) return { ok: true, id: this.lastSubmit.id };
    const cmd: CommandEnvelope = { id: crypto.randomUUID(), type, at: new Date().toISOString(), payload };
    const check = applyCommand(this.state(), cmd, { userId: me.id, role: me.role, deviceCode: me.deviceCode }, null);
    if (!check.ok) return { ok: false, error: check.error };
    this.lastSubmit = { key, at: nowMs, id: cmd.id };
    const next = [...this.outbox(), cmd];
    this.outbox.set(next);
    await kv.set('outbox', next);
    void this.sync();
    return { ok: true, id: cmd.id };
  }

  async dismissProblem(id: string): Promise<void> {
    const next = this.problems().filter((p) => p.command.id !== id);
    this.problems.set(next);
    await kv.set('problems', next);
  }

  private async api(path: string, init?: RequestInit): Promise<Response> {
    const token = this.session.token();
    return fetch(`${environment.apiBase}${path}`, {
      ...init,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, ...(init?.headers ?? {}) },
    });
  }

  async sync(): Promise<void> {
    if (!this.session.token()) return;
    if (this.syncing()) {
      this.syncAgain = true;
      return;
    }
    this.syncAgain = false;
    this.syncing.set(true);
    try {
      // Send the outbox, oldest first, in small batches.
      while (this.outbox().length) {
        const batch = this.outbox().slice(0, 20);
        const res = await this.api('/api/commands', { method: 'POST', body: JSON.stringify({ commands: batch }) });
        if (res.status === 401) throw new Error('device_not_allowed');
        if (!res.ok) throw new Error(`send failed ${res.status}`);
        const { results } = (await res.json()) as { results: { id: string; ok: boolean; error?: string }[] };
        const done = new Set<string>();
        const refused: Problem[] = [];
        for (const r of results) {
          if (r.ok) done.add(r.id);
          else if (r.error !== 'save_failed') {
            done.add(r.id);
            const command = batch.find((c) => c.id === r.id);
            if (command) refused.push({ command, error: r.error ?? 'server_error' });
          }
        }
        if (!done.size) break; // try again later
        const left = this.outbox().filter((c) => !done.has(c.id));
        this.outbox.set(left);
        await kv.set('outbox', left);
        if (refused.length) {
          const problems = [...this.problems(), ...refused];
          this.problems.set(problems);
          await kv.set('problems', problems);
        }
      }
      const res = await this.api('/api/state');
      if (res.status === 401) throw new Error('device_not_allowed');
      if (!res.ok) throw new Error(`state failed ${res.status}`);
      const data = (await res.json()) as { state: State; serverTime: string; me: Me };
      this.serverState.set(data.state);
      this.lastSync.set(data.serverTime);
      await kv.set('state', data.state);
      await kv.set('lastSync', data.serverTime);
      await this.session.updateMe(data.me);
      this.online.set(true);
    } catch (e) {
      if (e instanceof TypeError) this.online.set(false); // no connection
      else if ((e as Error).message === 'device_not_allowed') this.session.deviceRemoved();
      else console.warn(e);
    } finally {
      this.syncing.set(false);
    }
    // An entry made while this sync ran goes out now, not at the next 30-second tick.
    if (this.syncAgain && this.outbox().length && this.online()) void this.sync();
  }
}
