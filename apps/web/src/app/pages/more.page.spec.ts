import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { emptyState } from '@copra/core';
import { BooksService } from '../core/books.service';
import { I18n } from '../core/i18n';
import { SessionService } from '../core/session.service';
import { MorePage } from './more.page';
import { InstallService } from '../core/install.service';

const tick = () => new Promise((r) => setTimeout(r, 0));

function open(opts: { stuck?: number; unsent?: number; apk?: boolean } = {}) {
  const outbox = signal<any[]>(Array.from({ length: opts.unsent ?? 0 }, (_, i) => ({ id: `c${i}` })));
  let syncs = 0;
  let signOuts = 0;
  const books = {
    state: computed(() => emptyState()),
    outbox,
    sync: async () => {
      syncs++;
      outbox.set(outbox().slice(0, opts.stuck ?? 0));
    },
  };
  const session = {
    me: signal({ id: 'u2', name: 'Kuya Ben', role: 'manager', deviceCode: 'D2' }),
    isOwner: signal(false),
    lockNow: () => {},
    signOut: async () => {
      signOuts++;
      return { ok: true as const };
    },
  };
  TestBed.configureTestingModule({
    imports: [MorePage],
    providers: [
      provideRouter([]),
      { provide: BooksService, useValue: books },
      { provide: SessionService, useValue: session },
      { provide: InstallService, useValue: { apkReady: signal(opts.apk ?? false), isAndroid: () => false, way: () => null, prompt: () => {} } },
    ],
  });
  TestBed.inject(I18n).setLang('en');
  const fixture = TestBed.createComponent(MorePage);
  let left = 0;
  fixture.componentInstance.leave = () => left++;
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const tap = async (text: string) => {
    const b = Array.from(el.querySelectorAll('button')).find((x) => x.textContent?.trim() === text) as HTMLButtonElement;
    if (!b) throw new Error(`no button ${text}`);
    b.click();
    for (let i = 0; i < 4; i++) {
      await tick();
      fixture.detectChanges();
    }
  };
  return { el, tap, counts: () => ({ syncs, signOuts, left }) };
}

describe('sign out of this phone', () => {
  it('asks first, sends what is waiting, then signs out and goes to setup', async () => {
    const t = open({ unsent: 2 });
    await t.tap('Sign out of this phone');
    const rb = t.el.querySelector('.readback')!.textContent!;
    expect(rb).toContain('Sign Kuya Ben out of this phone?');
    expect(rb).toContain('2 entries are not sent yet');
    expect(t.counts().signOuts).toBe(0);
    await t.tap('Sign out');
    expect(t.counts()).toEqual({ syncs: 1, signOuts: 1, left: 1 });
  });

  it('stays signed in while entries cannot be sent', async () => {
    const t = open({ unsent: 3, stuck: 3 });
    await t.tap('Sign out of this phone');
    await t.tap('Sign out');
    expect(t.counts().signOuts).toBe(0);
    expect(t.counts().left).toBe(0);
    expect(t.el.querySelector('.error')?.textContent).toContain('3 entries could not be sent yet');
  });

  it('No goes back without signing out', async () => {
    const t = open();
    await t.tap('Sign out of this phone');
    await t.tap('No');
    expect(t.el.querySelector('.readback')).toBeNull();
    expect(t.counts().signOuts).toBe(0);
  });
});

describe('the Android app on More', () => {
  it('is offered on every phone once it is built, saying it is for Android', () => {
    const t = open({ apk: true });
    const card = t.el.querySelector('.apk')!;
    expect(card.textContent).toContain('For Android phones only');
    expect(card.querySelector('a')!.getAttribute('href')).toBe('/copra.apk');
  });

  it('is not shown before it is built', () => {
    const t = open();
    expect(t.el.querySelector('.apk')).toBeNull();
  });
});
