import { TestBed } from '@angular/core/testing';
import { Component, signal } from '@angular/core';
import { Router, provideRouter } from '@angular/router';
import { I18n } from '../core/i18n';
import { SessionService } from '../core/session.service';
import { LockPage } from './lock.page';

@Component({ template: '' })
class Home {}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('PIN screen after Lock the app', () => {
  it('one right PIN opens the app, checked once', async () => {
    const unlocked = signal(false);
    const tries: string[] = [];
    const session = {
      me: signal({ id: 'u1', name: 'Nanay', role: 'owner', deviceCode: 'D1' }),
      isSite: signal(false),
      device: signal({ token: 't' }),
      hasPin: signal(true),
      hasFingerprint: signal(false),
      unlocked,
      checkPin: async (pin: string) => {
        tries.push(pin);
        unlocked.set(true);
        return { result: 'ok' as const };
      },
    };
    TestBed.configureTestingModule({ imports: [LockPage], providers: [provideRouter([{ path: '', component: Home }, { path: 'lock', component: LockPage }]), { provide: SessionService, useValue: session }] });
    TestBed.inject(I18n).setLang('en');
    const router = TestBed.inject(Router);
    await router.navigateByUrl('/lock');
    const fixture = TestBed.createComponent(LockPage);
    fixture.detectChanges();
    const key = (k: string) => (Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button.key')).find((b) => b.textContent?.trim() === k) as HTMLButtonElement).click();
    for (const k of ['2', '5', '8', '0']) key(k);
    for (let i = 0; i < 4; i++) await tick();
    expect(tries).toEqual(['2580']);
    expect(router.url).toBe('/');
  });
});
