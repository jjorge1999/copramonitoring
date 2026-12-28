import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { Component } from '@angular/core';
import { SwUpdate, type VersionEvent } from '@angular/service-worker';
import { Subject } from 'rxjs';
import { UpdatesService } from './updates.service';
import { deviceKind, shortDate } from './device-name';

@Component({ template: '' })
class Blank {}

function setup() {
  const versionUpdates = new Subject<VersionEvent>();
  const unrecoverable = new Subject<any>();
  const sw = { isEnabled: true, versionUpdates, unrecoverable, checks: 0, activated: 0, checkForUpdate: async () => { sw.checks++; return false; }, activateUpdate: async () => { sw.activated++; return true; } };
  TestBed.configureTestingModule({
    providers: [provideRouter([{ path: '', component: Blank }, { path: 'buy', component: Blank }, { path: 'welcome', component: Blank }, { path: 'lock', component: Blank }]), { provide: SwUpdate, useValue: sw }],
  });
  const updates = TestBed.inject(UpdatesService);
  const router = TestBed.inject(Router);
  let reloads = 0;
  let clock = 1_000_000;
  updates.reload = () => reloads++;
  updates.now = () => clock;
  return { sw, versionUpdates, updates, router, reloads: () => reloads, advance: (ms: number) => (clock += ms) };
}
const ready = { type: 'VERSION_READY', currentVersion: { hash: 'a' }, latestVersion: { hash: 'b' } } as VersionEvent;
const flush = () => new Promise((r) => setTimeout(r, 0));

describe('new versions reach the phone', () => {
  it('checks for a new version when the app starts', async () => {
    const t = setup();
    t.updates.start();
    await flush();
    expect(t.sw.checks).toBe(1);
  });

  it('switches at once when the app has just opened', async () => {
    const t = setup();
    await t.router.navigateByUrl('/buy');
    t.updates.start();
    t.versionUpdates.next(ready);
    await flush();
    expect(t.sw.activated).toBe(1);
    expect(t.reloads()).toBe(1);
  });

  it('waits while someone is typing an entry, then switches back on the home screen', async () => {
    const t = setup();
    t.updates.start();
    await t.router.navigateByUrl('/buy');
    t.advance(60_000);
    t.versionUpdates.next(ready);
    await flush();
    expect(t.reloads()).toBe(0);
    await t.router.navigateByUrl('/');
    await flush();
    expect(t.reloads()).toBe(1);
  });

  it('never switches while a phone is being set up', async () => {
    const t = setup();
    await t.router.navigateByUrl('/welcome');
    t.updates.start();
    t.versionUpdates.next(ready);
    await flush();
    expect(t.reloads()).toBe(0);
  });

  it('never switches while the PIN is being typed, and switches right after it opens', async () => {
    const t = setup();
    // The app opens on the PIN screen (after Lock the app, or 12 hours unused) and a new version arrives.
    await t.router.navigateByUrl('/lock');
    t.updates.start();
    t.versionUpdates.next(ready);
    await flush();
    expect(t.reloads()).toBe(0);
    // Coming back to the app on the PIN screen does not reload either.
    document.dispatchEvent(new Event('visibilitychange'));
    expect(t.reloads()).toBe(0);
    // One right PIN opens the home screen, and the new version goes in then.
    await t.router.navigateByUrl('/');
    await flush();
    expect(t.reloads()).toBe(1);
  });

  it('on the site tablet, switches only on its start screen', async () => {
    const t = setup();
    let atHome = false;
    t.updates.setIdleCheck(() => atHome);
    t.updates.start();
    t.advance(60_000);
    t.versionUpdates.next(ready);
    await flush();
    expect(t.reloads()).toBe(0);
    atHome = true;
    t.updates.idleNow();
    expect(t.reloads()).toBe(1);
  });
});

describe('phone names on the setup screen', () => {
  it('turns user agent text into a plain name', () => {
    expect(deviceKind('Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) Apple')).toBe('iPhone');
    expect(deviceKind('Mozilla/5.0 (Linux; Android 14; SM-A155F) AppleWebKit/537.36 Mobile Safari')).toBe('Android phone');
    expect(deviceKind('Mozilla/5.0 (Linux; Android 13; SM-X200) AppleWebKit/537.36 Safari')).toBe('Android tablet');
    expect(deviceKind('iPhone')).toBe('iPhone');
    expect(deviceKind(null)).toBe('Phone');
  });

  it('shows dates short, in Manila time', () => {
    expect(shortDate('2026-12-28T06:38:30.574Z', new Date('2026-12-28T08:00:00Z'))).toBe('Dec 28');
    expect(shortDate('2025-12-31T20:00:00Z', new Date('2026-12-28T08:00:00Z'))).toBe('Jan 1');
  });
});

describe('the Update now button', () => {
  it('switches to a newer version straight away, even mid-entry', async () => {
    const t = setup();
    await t.router.navigateByUrl('/buy');
    t.sw.checkForUpdate = async () => true;
    expect(await t.updates.updateNow()).toBe('reloading');
    expect(t.sw.activated).toBe(1);
    expect(t.reloads()).toBe(1);
  });

  it('says so when the phone already has the newest version', async () => {
    const t = setup();
    expect(await t.updates.updateNow()).toBe('newest');
    expect(t.reloads()).toBe(0);
  });

  it('says there is no signal when the check fails', async () => {
    const t = setup();
    t.sw.checkForUpdate = async () => {
      throw new Error('offline');
    };
    expect(await t.updates.updateNow()).toBe('offline');
    expect(t.reloads()).toBe(0);
  });
});
