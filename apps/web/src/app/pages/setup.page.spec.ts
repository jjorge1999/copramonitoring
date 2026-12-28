import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { I18n } from '../core/i18n';
import { SetupPage } from './setup.page';

type Call = { method: string; path: string; body: any };

/** A tiny stand-in for the admin API, with one owner, one manager who has entries, and one person with none. */
function fakeApi() {
  const calls: Call[] = [];
  const users = [
    { id: 'u1', name: 'Nanay', role: 'owner', disabled_at: null as string | null },
    { id: 'u2', name: 'Manager', role: 'manager', disabled_at: null as string | null },
    { id: 'u3', name: 'Pinsan', role: 'manager', disabled_at: null as string | null },
  ];
  const records: Record<string, number> = { u1: 9, u2: 4, u3: 0 };
  const devices = [{ id: 'd2', user_id: 'u2', code: 'D2', name: 'phone', last_seen_at: '2026-12-28', revoked_at: null as string | null }];
  const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  const fetchFn = async (url: string, init: RequestInit) => {
    const path = new URL(url, 'https://x').pathname;
    const body = init.body ? JSON.parse(String(init.body)) : null;
    calls.push({ method: init.method ?? 'GET', path, body });
    if (path === '/api/admin/users' && init.method === 'GET') return reply({ users: [...users], devices: [...devices] });
    let m = /^\/api\/admin\/users\/(\w+)\/records$/.exec(path);
    if (m) return reply({ id: m[1], records: records[m[1]!] });
    m = /^\/api\/admin\/users\/(\w+)\/remove$/.exec(path);
    if (m) {
      const i = users.findIndex((u) => u.id === m![1]);
      if (records[m[1]!]) {
        users[i]!.disabled_at = '2026-12-28';
        devices.forEach((d) => d.user_id === m![1] && (d.revoked_at = '2026-12-28'));
        return reply({ removed: 'kept_for_records', records: records[m[1]!] });
      }
      users.splice(i, 1);
      return reply({ removed: 'deleted', records: 0 });
    }
    m = /^\/api\/admin\/users\/(\w+)\/restore$/.exec(path);
    if (m) {
      users.find((u) => u.id === m![1])!.disabled_at = null;
      return reply({ ok: true });
    }
    m = /^\/api\/admin\/users\/(\w+)$/.exec(path);
    if (m) {
      if (m[1] === 'u1' && body.role === 'manager') return reply({ error: 'last_owner' }, 409);
      Object.assign(users.find((u) => u.id === m![1])!, body);
      return reply({ ok: true });
    }
    return reply({ error: 'not_found' }, 404);
  };
  return { calls, users, fetchFn };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

async function open() {
  const api = fakeApi();
  globalThis.fetch = api.fetchFn as typeof fetch;
  TestBed.configureTestingModule({ imports: [SetupPage], providers: [provideRouter([])] });
  TestBed.inject(I18n).setLang('en');
  const fixture = TestBed.createComponent(SetupPage);
  const page = fixture.componentInstance;
  const el = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      await tick();
      fixture.detectChanges();
    }
  };
  page.key.set('admin-key-0123456789');
  await page.load();
  await settle();
  const tap = async (text: string, within: ParentNode = el) => {
    const b = Array.from(within.querySelectorAll('button')).find((x) => x.textContent?.trim() === text) as HTMLButtonElement | undefined;
    if (!b) throw new Error(`no button ${text}`);
    b.click();
    await settle();
  };
  const card = (name: string) => Array.from(el.querySelectorAll('.person')).find((c) => c.querySelector('.person-name')?.textContent?.trim() === name)!;
  return { api, page, el, tap, card, settle };
}

describe('setup: editing and removing people', () => {
  it('renames a person and changes their role', async () => {
    const { api, el, tap, card } = await open();
    await tap('Edit', card('Manager'));
    const box = el.querySelector('input.search') as HTMLInputElement;
    box.value = 'Kuya Ben';
    box.dispatchEvent(new Event('input'));
    await tap('Owner');
    await tap('Save');
    expect(api.calls.find((c) => c.path === '/api/admin/users/u2')?.body).toEqual({ name: 'Kuya Ben', role: 'owner' });
    expect(el.textContent).toContain('Kuya Ben');
  });

  it('explains that the last owner has to stay', async () => {
    const { el, tap, card } = await open();
    await tap('Edit', card('Nanay'));
    await tap('Manager', el.querySelector('.segmented')!);
    await tap('Save');
    expect(el.querySelector('.error')?.textContent).toContain('Keep at least one owner');
  });

  it('shows a read-back first, then keeps a person with entries for the books', async () => {
    const { api, el, tap, card } = await open();
    await tap('Remove', card('Manager'));
    expect(el.querySelector('.readback')?.textContent).toContain('Remove Manager?');
    expect(el.querySelector('.readback')?.textContent).toContain('stay in the books');
    expect(api.calls.some((c) => c.path.endsWith('/remove'))).toBe(false);
    await tap('Remove', el.querySelector('.readback')!);
    expect(el.querySelector('.saved')?.textContent).toContain('Their past entries are kept');
    expect(Array.from(el.querySelectorAll('.person-name')).map((n) => n.textContent?.trim())).toEqual(['Nanay', 'Pinsan']);
    expect(el.textContent).toContain('Removed people');
    await tap('Bring back');
    expect(api.users.find((u) => u.id === 'u2')?.disabled_at).toBeNull();
  });

  it('deletes for good a person with no entries, and No changes nothing', async () => {
    const { api, el, tap, card } = await open();
    await tap('Remove', card('Pinsan'));
    expect(el.querySelector('.readback')?.textContent).toContain('deleted for good');
    await tap('No');
    expect(api.calls.some((c) => c.path.endsWith('/remove'))).toBe(false);
    await tap('Remove', card('Pinsan'));
    await tap('Remove', el.querySelector('.readback')!);
    expect(el.querySelector('.saved')?.textContent).toContain('Pinsan was deleted');
    expect(api.users.some((u) => u.id === 'u3')).toBe(false);
  });
});
