import { Component, inject, signal } from '@angular/core';
import { environment } from '../../environments/environment';
import { TPipe } from '../core/i18n';
import { TopBar } from '../ui/ui';

interface AdminUser {
  id: string;
  name: string;
  role: string;
  disabled_at: string | null;
}
interface AdminDevice {
  id: string;
  user_id: string;
  code: string;
  name: string | null;
  last_seen_at: string | null;
  revoked_at: string | null;
}

/**
 * Jomz's setup screen (/setup): add people, make a one-time setup code for a
 * phone, and remove a lost phone. Needs the admin key; the key is kept only
 * for this browser session, never saved.
 */
@Component({
  selector: 'app-setup',
  imports: [TPipe, TopBar],
  template: `
    <app-top [title]="'setup.title' | t" />
    <main class="page">
      @if (!loaded()) {
        <label class="q">
          <span class="q-text">{{ 'setup.key' | t }}</span>
          <input class="search" type="password" autocomplete="off" [value]="key()" (input)="key.set($any($event.target).value)" />
        </label>
        <button type="button" class="btn primary big" [disabled]="!key()" (click)="load()">{{ 'common.next' | t }}</button>
      } @else {
        <h2>{{ 'setup.people' | t }}</h2>
        <ul class="rows">
          @for (u of users(); track u.id) {
            <li [class.voided]="u.disabled_at">
              <div class="row-main">
                <span>{{ u.name }} · {{ u.role }}</span>
                @if (!u.disabled_at) {
                  <button type="button" class="btn small" (click)="code(u.id)">{{ 'setup.make_code' | t }}</button>
                }
              </div>
              @if (codes()[u.id]; as c) {
                <p class="code">{{ c }}</p>
                <small>{{ 'setup.code_hint' | t }}</small>
              }
              @for (d of devicesOf(u.id); track d.id) {
                <div class="row-main">
                  <small>{{ d.code }} · {{ d.name || '' }} · {{ d.revoked_at ? ('setup.removed' | t) : (d.last_seen_at ?? '') }}</small>
                  @if (!d.revoked_at) {
                    <button type="button" class="btn small no" (click)="revoke(d.id)">{{ 'setup.remove_phone' | t }}</button>
                  }
                </div>
              }
            </li>
          }
        </ul>
        <h2>{{ 'setup.add_person' | t }}</h2>
        <input class="search" [placeholder]="'common.name' | t" [value]="name()" (input)="name.set($any($event.target).value)" />
        <div class="yes-no">
          <button type="button" class="btn" [disabled]="!name().trim()" (click)="add('owner')">{{ 'role.owner' | t }}</button>
          <button type="button" class="btn" [disabled]="!name().trim()" (click)="add('manager')">{{ 'role.manager' | t }}</button>
        </div>
        <button type="button" class="btn big" (click)="name.set(name().trim() || 'Site tablet'); add('site')">{{ 'setup.add_tablet' | t }}</button>
      }
      @if (error()) {
        <p class="error">{{ error() }}</p>
      }
    </main>
  `,
})
export class SetupPage {
  readonly key = signal('');
  readonly loaded = signal(false);
  readonly users = signal<AdminUser[]>([]);
  readonly devices = signal<AdminDevice[]>([]);
  readonly codes = signal<Record<string, string>>({});
  readonly name = signal('');
  readonly error = signal('');

  private async call(method: string, path: string, body?: unknown) {
    const res = await fetch(`${environment.apiBase}${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-admin-key': this.key() },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? `error ${res.status}`);
    return data;
  }

  devicesOf(userId: string) {
    return this.devices().filter((d) => d.user_id === userId);
  }

  async load() {
    try {
      const data = await this.call('GET', '/api/admin/users');
      this.users.set(data.users);
      this.devices.set(data.devices);
      this.loaded.set(true);
      this.error.set('');
    } catch (e) {
      this.error.set(String((e as Error).message));
    }
  }

  async add(role: 'owner' | 'manager' | 'site') {
    try {
      await this.call('POST', '/api/admin/users', { name: this.name().trim(), role });
      this.name.set('');
      await this.load();
    } catch (e) {
      this.error.set(String((e as Error).message));
    }
  }

  async code(userId: string) {
    try {
      const data = await this.call('POST', '/api/admin/enroll-codes', { userId });
      this.codes.update((c) => ({ ...c, [userId]: `${data.code.slice(0, 4)} ${data.code.slice(4)}` }));
    } catch (e) {
      this.error.set(String((e as Error).message));
    }
  }

  async revoke(deviceId: string) {
    try {
      await this.call('POST', `/api/admin/devices/${deviceId}/revoke`);
      await this.load();
    } catch (e) {
      this.error.set(String((e as Error).message));
    }
  }
}
