import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter, Router, UrlTree } from '@angular/router';
import { SessionService } from './core/session.service';
import { notSetUp, signedIn } from './app.routes';

/** A phone that is set up with a PIN, whose saved setup is read a moment after the app starts. */
function slowPhone() {
  let done!: () => void;
  const device = signal<unknown>(null);
  const hasPin = signal(false);
  const session = {
    device,
    hasPin,
    isSite: () => false,
    unlocked: signal(true),
    whenReady: new Promise<void>((r) => (done = r)),
  };
  const finishReading = () => {
    device.set({ token: 't', me: { id: 'u', role: 'owner' } });
    hasPin.set(true);
    done();
  };
  return { session, finishReading };
}

function run(guard: typeof signedIn, session: unknown) {
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: SessionService, useValue: session }] });
  return TestBed.runInInjectionContext(() => guard(null as never, null as never)) as Promise<boolean | UrlTree>;
}

describe('opening the app on a phone that is set up', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('waits for the saved setup before deciding, so it never asks to pick a PIN again', async () => {
    const { session, finishReading } = slowPhone();
    const result = run(signedIn, session);
    setTimeout(finishReading, 5);
    expect(await result).toBe(true);
  });

  it('sends a set-up phone away from the setup screens into the app', async () => {
    const { session, finishReading } = slowPhone();
    const result = run(notSetUp, session);
    finishReading();
    const r = await result;
    expect(r instanceof UrlTree && TestBed.inject(Router).serializeUrl(r)).toBe('/');
  });
});
