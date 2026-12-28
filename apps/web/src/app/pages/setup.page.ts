import { Component, computed, inject, signal } from '@angular/core';
import { environment } from '../../environments/environment';
import { deviceKind, shortDate } from '../core/device-name';
import { I18n, TPipe } from '../core/i18n';
import type { Key } from '../core/dict';
import { ReadBack, TopBar, type ReadLine } from '../ui/ui';

interface AdminUser {
  id: string;
  name: string;
  role: 'owner' | 'manager' | 'site';
  disabled_at: string | null;
}
interface AdminDevice {
  id: string;
  user_id: string;
  code: string;
  name: string | null;
  created_at: string | null;
  last_seen_at: string | null;
  revoked_at: string | null;
}

const SESSION_KEY = 'copra-admin-session';
interface AdminSession {
  token: string;
  expiresAt: string;
}

/**
 * Jomz's setup screen (/setup): add people, edit or remove them, make a
 * one-time setup code for a phone, and remove a lost phone. The admin key is
 * typed once and traded for a 30-day session token, which this device keeps
 * (never the key itself) until it runs out or Jomz taps Sign out.
 *
 * Removing someone who has entries keeps them in the books (their name stays
 * on past records) but takes them off every list and shuts out their phones.
 * Someone with no entries at all is deleted for good. Either way a plain
 * read-back comes first.
 */
@Component({
  selector: 'app-setup',
  imports: [TPipe, TopBar, ReadBack],
  template: `
    <app-top [title]="'setup.title' | t" [back]="screenBack()" />
    <main class="page">
      @if (!loaded()) {
        <label class="q">
          <span class="q-text">{{ 'setup.key' | t }}</span>
          <input class="search" type="password" autocomplete="off" [value]="key()" (input)="key.set($any($event.target).value)" (keydown.enter)="signIn()" />
        </label>
        <button type="button" class="btn primary big" [disabled]="!key() || busy()" (click)="signIn()">{{ 'common.next' | t }}</button>
      } @else if (editing(); as u) {
        <h2>{{ 'setup.edit_title' | t: { name: u.name } }}</h2>
        <label class="q">
          <span class="q-text">{{ 'common.name' | t }}</span>
          <input class="search" [value]="editName()" (input)="editName.set($any($event.target).value)" />
        </label>
        <div class="q">
          <span class="q-text">{{ 'setup.role' | t }}</span>
          @if (u.role === 'site') {
            <p class="hint">{{ 'setup.tablet_role' | t }}</p>
          } @else {
            <div class="segmented">
              <button type="button" class="seg" [class.on]="editRole() === 'owner'" (click)="editRole.set('owner')">{{ 'role.owner' | t }}</button>
              <button type="button" class="seg" [class.on]="editRole() === 'manager'" (click)="editRole.set('manager')">{{ 'role.manager' | t }}</button>
            </div>
          }
        </div>
        @if (error()) {
          <p class="error">{{ error() }}</p>
        }
        <div class="yes-no">
          <button type="button" class="btn" (click)="closeScreens()">{{ 'setup.cancel' | t }}</button>
          <button type="button" class="btn primary" [disabled]="busy() || !editName().trim()" (click)="saveEdit()">{{ 'common.save' | t }}</button>
        </div>
      } @else if (removing(); as r) {
        <app-readback
          [sentence]="'setup.remove_q' | t: { name: r.user.name }"
          [lines]="removeLines()"
          [warnings]="[(r.records > 0 ? 'setup.remove_keep' : 'setup.remove_delete') | t]"
          [error]="error()"
          [yesLabel]="'setup.remove' | t"
          [busy]="busy()"
          (yes)="confirmRemove()"
          (no)="closeScreens()"
        />
      } @else {
        @if (notice()) {
          <p class="saved">{{ notice() }}</p>
        }
        <h2>{{ 'setup.people' | t }}</h2>
        <div class="stack">
          @for (u of active(); track u.id) {
            <section class="card person">
              <div class="row-main">
                <div>
                  <div class="person-name">{{ u.name }}</div>
                  <span class="badge">{{ roleKey(u.role) | t }}</span>
                </div>
                <button type="button" class="btn small" (click)="code(u.id)">{{ 'setup.make_code' | t }}</button>
              </div>
              @if (codes()[u.id]; as c) {
                <div class="code-box">
                  <p class="code">{{ c }}</p>
                  <small>{{ 'setup.code_hint' | t }}</small>
                </div>
              }
              @for (d of activeDevicesOf(u.id); track d.id) {
                <div class="row-main device">
                  <small>{{ deviceLine(d) }}</small>
                  <button type="button" class="btn small no" (click)="revoke(d.id)">{{ 'setup.remove_phone' | t }}</button>
                </div>
              }
              @if (oldDevicesOf(u.id); as old) {
                @if (old.length) {
                  <!-- Signed-out phones stay out of the way until someone opens them. -->
                  <details class="old-devices">
                    <summary>{{ 'setup.old_devices' | t: { n: old.length } }}</summary>
                    @for (d of old; track d.id) {
                      <div class="row-main device voided">
                        <small>{{ deviceLine(d) }}</small>
                      </div>
                    }
                  </details>
                }
              }
              <div class="card-actions">
                <button type="button" class="btn small" (click)="startEdit(u)">{{ 'setup.edit' | t }}</button>
                <button type="button" class="btn small no" (click)="startRemove(u)">{{ 'setup.remove' | t }}</button>
              </div>
            </section>
          }
        </div>

        <h2>{{ 'setup.add_person' | t }}</h2>
        <input class="search" [placeholder]="'common.name' | t" [value]="name()" (input)="name.set($any($event.target).value)" />
        <div class="yes-no">
          <button type="button" class="btn" [disabled]="!name().trim() || busy()" (click)="add('owner')">{{ 'role.owner' | t }}</button>
          <button type="button" class="btn" [disabled]="!name().trim() || busy()" (click)="add('manager')">{{ 'role.manager' | t }}</button>
        </div>
        <button type="button" class="btn big" [disabled]="busy()" (click)="name.set(name().trim() || 'Site tablet'); add('site')">{{ 'setup.add_tablet' | t }}</button>

        <div class="row-main signed-in">
          <small>{{ 'setup.signed_in_until' | t: { date: sessionUntil() } }}</small>
          <button type="button" class="btn small" (click)="signOut()">{{ 'setup.sign_out' | t }}</button>
        </div>

        @if (removed().length) {
          <h2>{{ 'setup.removed_people' | t }}</h2>
          <ul class="rows">
            @for (u of removed(); track u.id) {
              <li>
                <div class="row-main">
                  <span class="muted">{{ u.name }} · {{ roleKey(u.role) | t }}</span>
                  <button type="button" class="btn small" (click)="restore(u)">{{ 'setup.bring_back' | t }}</button>
                </div>
              </li>
            }
          </ul>
        }
        @if (error()) {
          <p class="error">{{ error() }}</p>
        }
      }
    </main>
  `,
})
export class SetupPage {
  private i18n = inject(I18n);
  readonly key = signal('');
  readonly loaded = signal(false);
  readonly users = signal<AdminUser[]>([]);
  readonly devices = signal<AdminDevice[]>([]);
  readonly codes = signal<Record<string, string>>({});
  readonly name = signal('');
  readonly error = signal('');
  readonly notice = signal('');
  readonly busy = signal(false);
  readonly session = signal<AdminSession | null>(null);
  readonly sessionUntil = computed(() => {
    const s = this.session();
    return s ? new Date(s.expiresAt).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '';
  });

  constructor() {
    const saved = readSession();
    if (saved) {
      this.session.set(saved);
      void this.load();
    }
  }

  readonly editing = signal<AdminUser | null>(null);
  readonly editName = signal('');
  readonly editRole = signal<'owner' | 'manager' | 'site'>('owner');
  readonly removing = signal<{ user: AdminUser; records: number } | null>(null);

  readonly active = computed(() => this.users().filter((u) => !u.disabled_at));
  readonly removed = computed(() => this.users().filter((u) => u.disabled_at));
  /** Inside edit or remove, Back returns to the list instead of leaving the page. */
  readonly screenBack = computed(() => (this.editing() || this.removing() ? () => this.closeScreens() : null));

  readonly removeLines = computed<ReadLine[]>(() => {
    const r = this.removing();
    if (!r) return [];
    const working = this.devicesOf(r.user.id).filter((d) => !d.revoked_at).length;
    return [
      { label: this.i18n.t('setup.role'), value: this.i18n.t(this.roleKey(r.user.role)) },
      { label: this.i18n.t('setup.phones'), value: this.i18n.t('setup.phones_active', { n: working }) },
      { label: this.i18n.t('setup.records'), value: String(r.records), strong: true },
    ];
  });

  roleKey(role: AdminUser['role']): Key {
    return `role.${role}` as Key;
  }

  private async call(method: string, path: string, body?: unknown) {
    const res = await fetch(`${environment.apiBase}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...this.authHeader() },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && this.session()) {
      // The session ran out, was signed out elsewhere, or the admin key changed: ask for the key again.
      this.forgetSession();
      this.loaded.set(false);
    }
    if (!res.ok) throw new Error(data.error ?? `error ${res.status}`);
    return data;
  }

  private authHeader(): Record<string, string> {
    const s = this.session();
    return s ? { 'x-admin-session': s.token } : { 'x-admin-key': this.key() };
  }

  private forgetSession() {
    this.session.set(null);
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch {
      /* private mode: nothing was kept */
    }
  }

  /** Trade the admin key for a 30-day session on this device. The key itself is not kept. */
  async signIn() {
    if (!this.key() || this.busy()) return;
    this.busy.set(true);
    try {
      const data = (await this.call('POST', '/api/admin/session')) as AdminSession;
      this.session.set({ token: data.token, expiresAt: data.expiresAt });
      try {
        localStorage.setItem(SESSION_KEY, JSON.stringify(this.session()));
      } catch {
        /* private mode: signed in for this visit only */
      }
      this.key.set('');
      await this.load();
    } catch (e) {
      this.fail(e);
    } finally {
      this.busy.set(false);
    }
  }

  async signOut() {
    try {
      await this.call('POST', '/api/admin/session/end');
    } catch {
      /* offline: the token is still forgotten here */
    }
    this.forgetSession();
    this.loaded.set(false);
    this.users.set([]);
    this.devices.set([]);
    this.codes.set({});
    this.notice.set('');
    this.error.set('');
  }

  private fail(e: unknown) {
    const code = String((e as Error).message);
    if (code === 'session_ended') this.error.set('');
    else this.error.set(code === 'last_owner' ? this.i18n.t('setup.last_owner') : code);
  }

  devicesOf(userId: string) {
    return this.devices().filter((d) => d.user_id === userId);
  }

  /** Phones and tablets that are signed in now: shown first. */
  activeDevicesOf(userId: string) {
    return this.devicesOf(userId).filter((d) => !d.revoked_at);
  }

  /** Phones and tablets that were signed out: kept, but tucked away. */
  oldDevicesOf(userId: string) {
    return this.devicesOf(userId).filter((d) => d.revoked_at);
  }

  closeScreens() {
    this.editing.set(null);
    this.removing.set(null);
    this.error.set('');
  }

  async load() {
    try {
      const data = await this.call('GET', '/api/admin/users');
      this.users.set(data.users);
      this.devices.set(data.devices);
      this.loaded.set(true);
      this.error.set('');
    } catch (e) {
      this.fail(e);
    }
  }

  /** One tap adds one person: the buttons wait until the first add is done. */
  async add(role: 'owner' | 'manager' | 'site') {
    if (this.busy()) return;
    this.busy.set(true);
    try {
      await this.call('POST', '/api/admin/users', { name: this.name().trim(), role });
      this.name.set('');
      this.notice.set('');
      await this.load();
    } catch (e) {
      this.fail(e);
    } finally {
      this.busy.set(false);
    }
  }

  /** "D1 · iPhone · added Dec 28 · last used Dec 28", in plain words. */
  deviceLine(d: AdminDevice): string {
    const parts = [d.code, deviceKind(d.name)];
    if (d.created_at) parts.push(this.i18n.t('setup.added_on', { date: shortDate(d.created_at) }));
    if (d.revoked_at) parts.push(this.i18n.t('setup.removed', { date: shortDate(d.revoked_at) }));
    else if (d.last_seen_at) parts.push(this.i18n.t('setup.last_used', { date: shortDate(d.last_seen_at) }));
    return parts.join(' · ');
  }

  async code(userId: string) {
    try {
      const data = await this.call('POST', '/api/admin/enroll-codes', { userId });
      this.codes.update((c) => ({ ...c, [userId]: `${data.code.slice(0, 4)} ${data.code.slice(4)}` }));
    } catch (e) {
      this.fail(e);
    }
  }

  async revoke(deviceId: string) {
    try {
      await this.call('POST', `/api/admin/devices/${deviceId}/revoke`);
      await this.load();
    } catch (e) {
      this.fail(e);
    }
  }

  startEdit(u: AdminUser) {
    this.error.set('');
    this.notice.set('');
    this.editName.set(u.name);
    this.editRole.set(u.role);
    this.editing.set(u);
  }

  async saveEdit() {
    const u = this.editing();
    if (!u) return;
    this.busy.set(true);
    try {
      const body: Record<string, string> = { name: this.editName().trim() };
      if (u.role !== 'site') body['role'] = this.editRole();
      await this.call('POST', `/api/admin/users/${u.id}`, body);
      this.closeScreens();
      this.notice.set(this.i18n.t('common.saved'));
      await this.load();
    } catch (e) {
      this.fail(e);
    } finally {
      this.busy.set(false);
    }
  }

  async startRemove(u: AdminUser) {
    this.error.set('');
    this.notice.set('');
    try {
      const data = await this.call('GET', `/api/admin/users/${u.id}/records`);
      this.removing.set({ user: u, records: data.records });
    } catch (e) {
      this.fail(e);
    }
  }

  async confirmRemove() {
    const r = this.removing();
    if (!r) return;
    this.busy.set(true);
    try {
      const data = await this.call('POST', `/api/admin/users/${r.user.id}/remove`);
      this.closeScreens();
      this.notice.set(this.i18n.t(data.removed === 'deleted' ? 'setup.removed_deleted' : 'setup.removed_kept', { name: r.user.name }));
      await this.load();
    } catch (e) {
      this.fail(e);
    } finally {
      this.busy.set(false);
    }
  }

  async restore(u: AdminUser) {
    try {
      await this.call('POST', `/api/admin/users/${u.id}/restore`);
      this.notice.set(this.i18n.t('setup.brought_back', { name: u.name }));
      await this.load();
    } catch (e) {
      this.fail(e);
    }
  }
}

function readSession(): AdminSession | null {
  try {
    const s = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null') as AdminSession | null;
    if (s && typeof s.token === 'string' && typeof s.expiresAt === 'string' && Date.parse(s.expiresAt) > Date.now()) return s;
    localStorage.removeItem(SESSION_KEY);
  } catch {
    /* nothing usable kept */
  }
  return null;
}
