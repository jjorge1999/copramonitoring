import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { applyChanges, applyCommand, emptyState, type Actor, type CommandType, type State } from '@copra/core';
import { BooksService } from '../core/books.service';
import { I18n } from '../core/i18n';
import { newPinHash } from '../core/pin';
import { SessionService } from '../core/session.service';
import { DEVICE_KV } from '../core/store';
import { PayPage } from './pay.page';
import { SignPage } from './sign.page';
import { TabletPage } from './tablet.page';

const OWNER: Actor = { userId: 'u-owner', role: 'owner', deviceCode: 'D1' };
const MANAGER: Actor = { userId: 'u-mgr', role: 'manager', deviceCode: 'D2' };
const SITE: Actor = { userId: 'u-site', role: 'site', deviceCode: 'D3' };
const SIG = 'data:image/png;base64,' + 'A'.repeat(200);
const PIN = '2580';

let seq = 0;
function runner(start: State) {
  let s = start;
  const run = (actor: Actor, type: CommandType, payload: Record<string, unknown>, at: string) => {
    seq++;
    const id = `cmd-test-${String(seq).padStart(6, '0')}`;
    const r = applyCommand(s, { id, type, at, payload }, actor, null);
    if (!r.ok) throw new Error(`${type}: ${r.error} ${r.detail ?? ''}`);
    s = applyChanges(s, r.changes);
    return id;
  };
  return { run, get: () => s };
}

function baseState(): State {
  const s = emptyState();
  s.app_user = [
    { id: OWNER.userId, name: 'Nanay', role: 'owner', disabledAt: null, createdAt: '2026-12-01T00:00:00Z' },
    { id: MANAGER.userId, name: 'Mang Ramon', role: 'manager', disabledAt: null, createdAt: '2026-12-01T00:00:00Z' },
    { id: SITE.userId, name: 'Site tablet', role: 'site', disabledAt: null, createdAt: '2026-12-01T00:00:00Z' },
  ];
  return s;
}

const ago = (days: number, hour = 1) => {
  const d = new Date(Date.now() - days * 86400000);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};

/** Books with Ben the loader (PIN 2580, ₱500 a day accepted) and the manager's tablet PIN 2580. */
async function books() {
  const r = runner(baseState());
  const pin = await newPinHash(PIN);
  const start = ago(20);
  r.run(OWNER, 'cash_in', { category: 'capital_in', amountCents: 50_000_00 }, start);
  r.run(OWNER, 'set_setting', { key: 'default_daily_cents', value: 500_00 }, start);
  r.run(MANAGER, 'set_pin', { kind: 'staff', ...pin }, start);
  const ben = r.run(SITE, 'add_worker', { staffId: MANAGER.userId, name: 'Ben Cruz', kind: 'loader' }, start);
  r.run(SITE, 'set_pin', { kind: 'loader', staffId: MANAGER.userId, workerId: ben, ...pin }, start);
  const rate = r.get().worker_rate.find((x) => x.workerId === ben)!;
  r.run(SITE, 'accept_rate', { rateId: rate.id, signature: SIG }, start);
  return { r, ben };
}

function memoryKv() {
  const m = new Map<string, unknown>();
  return {
    get: async <T>(k: string) => m.get(k) as T | undefined,
    set: async (k: string, v: unknown) => void m.set(k, v),
    del: async (k: string) => void m.delete(k),
  };
}

function mount<T>(component: new (...a: any[]) => T, start: State, actor: Actor) {
  const state = signal(start);
  const submitted: { type: string; payload: Record<string, unknown> }[] = [];
  const fakeBooks = {
    state: computed(() => state()),
    outbox: signal([]),
    problems: signal([]),
    lastSync: signal(null),
    online: signal(true),
    submit: async (type: CommandType, payload: Record<string, unknown>) => {
      seq++;
      const id = `cmd-ui-${String(seq).padStart(6, '0')}`;
      const r = applyCommand(state(), { id, type, at: new Date().toISOString(), payload }, actor, null);
      if (!r.ok) return { ok: false, error: r.error };
      state.set(applyChanges(state(), r.changes));
      submitted.push({ type, payload });
      return { ok: true, id };
    },
  };
  const me = signal({ id: actor.userId, name: 'x', role: actor.role, deviceCode: actor.deviceCode });
  const signedOut: string[] = [];
  const fakeSession = { me, isOwner: signal(actor.role === 'owner'), isSite: signal(actor.role === 'site'), signOut: async () => (signedOut.push(actor.userId), { ok: true }) };
  TestBed.configureTestingModule({
    imports: [component as any],
    providers: [
      provideRouter([]),
      { provide: BooksService, useValue: fakeBooks },
      { provide: SessionService, useValue: fakeSession },
      // jsdom has no IndexedDB: the tablet's wrong-PIN counts are kept in memory here.
      { provide: DEVICE_KV, useValue: memoryKv() },
    ],
  });
  TestBed.inject(I18n).setLang('en');
  const fixture = TestBed.createComponent(component);
  return { fixture, submitted, state, signedOut, el: fixture.nativeElement as HTMLElement };
}

function tap(el: HTMLElement, selector: string, text: string) {
  const b = Array.from(el.querySelectorAll(selector)).find((x) => x.textContent?.includes(text)) as HTMLElement | undefined;
  if (!b) throw new Error(`no ${selector} with "${text}" in: ${el.textContent}`);
  b.click();
}

async function until(fixture: { whenStable(): Promise<unknown>; detectChanges(): void }, ok: () => boolean, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    fixture.detectChanges();
    await fixture.whenStable();
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('timed out; page says: ' + (document.body.textContent ?? '').slice(0, 600));
}

async function typePin(fixture: any, el: HTMLElement, pin: string) {
  // The keypad clears itself 150 ms after the fourth digit, as a person would see.
  await new Promise((r) => setTimeout(r, 200));
  for (const d of pin) {
    tap(el, 'button.key', d);
    fixture.detectChanges();
  }
  await fixture.whenStable();
}

describe('Site tablet', () => {
  it('lets a loader time in with their PIN and see My record', async () => {
    const { r, ben } = await books();
    const { fixture, el, submitted } = mount(TabletPage, r.get(), SITE);
    await until(fixture, () => !!el.textContent?.includes('Ben Cruz'));
    expect(el.textContent).toContain('Not timed in yet today');

    tap(el, 'button.loader-tile', 'Ben Cruz');
    await until(fixture, () => !!el.textContent?.includes('enter your PIN'));
    await typePin(fixture, el, '1111');
    await until(fixture, () => !!el.textContent?.includes('Wrong PIN. 4 tries left.'));
    await typePin(fixture, el, PIN);
    await until(fixture, () => !!el.querySelector('button.tap-btn'));
    tap(el, 'button.tap-btn', 'Time in');
    await until(fixture, () => !!el.textContent?.includes('Time in saved at'));
    expect(submitted.at(-1)).toEqual({ type: 'time_log', payload: { workerId: ben, type: 'in' } });

    // Next time Ben comes back he is on the site: no PIN for Lunch, Short break or Back to work.
    tap(el, 'button', 'OK');
    await until(fixture, () => !!el.textContent?.includes('Working since'));
    tap(el, 'button.loader-tile', 'Ben Cruz');
    await until(fixture, () => !!el.querySelector('button.tap-btn'));
    expect(el.textContent).not.toContain('enter your PIN');
    expect(el.querySelector('.today-times')?.textContent).toMatch(/^Time in \d/);
    const taps = Array.from(el.querySelectorAll('button.tap-btn')).map((b) => b.textContent?.trim());
    expect(taps).toEqual(['Lunch', 'Short break', 'Time out']);
    expect(el.querySelector('button.tap-btn.main')?.textContent?.trim()).toBe('Lunch');
    tap(el, 'button.tap-btn', 'Lunch');
    await until(fixture, () => !!el.textContent?.includes('Lunch saved at'));
    expect(submitted.at(-1)).toEqual({ type: 'time_log', payload: { workerId: ben, type: 'lunch' } });

    // Back from lunch: one tap, with Back to work as the big button.
    tap(el, 'button', 'OK');
    await until(fixture, () => !!el.querySelector('button.loader-tile'));
    tap(el, 'button.loader-tile', 'Ben Cruz');
    await until(fixture, () => !!el.querySelector('button.tap-btn.main'));
    expect(el.querySelector('button.tap-btn.main')?.textContent?.trim()).toBe('Back to work');
    tap(el, 'button.tap-btn', 'Back to work');
    await until(fixture, () => !!el.textContent?.includes('Back to work saved at'));

    // Time out asks for the PIN first, then saves.
    tap(el, 'button', 'OK');
    await until(fixture, () => !!el.querySelector('button.loader-tile'));
    tap(el, 'button.loader-tile', 'Ben Cruz');
    await until(fixture, () => !!el.querySelector('button.tap-btn.main'));
    expect(el.querySelector('button.tap-btn.main')?.textContent?.trim()).toBe('Time out'); // lunch is done
    tap(el, 'button.tap-btn', 'Time out');
    await until(fixture, () => !!el.textContent?.includes('enter your PIN'));
    expect(submitted.at(-1)?.payload).toMatchObject({ type: 'back' });
    await typePin(fixture, el, PIN);
    await until(fixture, () => !!el.textContent?.includes('Time out saved at'));
    expect(submitted.at(-1)).toEqual({ type: 'time_log', payload: { workerId: ben, type: 'out' } });

    // My record asks for the PIN too, and shows the week.
    tap(el, 'button', 'OK');
    await until(fixture, () => !!el.querySelector('button.loader-tile'));
    tap(el, 'button.loader-tile', 'Ben Cruz');
    await until(fixture, () => !!el.textContent?.includes('enter your PIN')); // timed out: off again
    await typePin(fixture, el, PIN);
    await until(fixture, () => !!el.querySelector('button.tap-btn'));
    tap(el, 'button', 'My record');
    await until(fixture, () => !!el.textContent?.includes('Days worked'));
    expect(el.textContent).toContain('₱500.00'); // pay so far and the rate
    expect(el.textContent).toContain('This screen closes by itself.');
    expect(el.querySelectorAll('input').length).toBe(0); // read-only
  }, 60_000);

  it('signs the tablet out only behind a manager or owner PIN', async () => {
    const { r } = await books();
    const { fixture, el, signedOut } = mount(TabletPage, r.get(), SITE);
    const page = fixture.componentInstance as TabletPage;
    let left = false;
    page.leave = () => (left = true);
    (page.books as any).sync = async () => {};
    await until(fixture, () => !!el.textContent?.includes('Manager'));
    // Nothing on the start screen signs the tablet out.
    expect(el.textContent).not.toContain('Sign out');
    tap(el, 'button', 'Manager');
    await until(fixture, () => !!el.textContent?.includes('Mang Ramon'));
    tap(el, 'button.pick', 'Mang Ramon');
    await until(fixture, () => !!el.textContent?.includes('enter your tablet PIN'));
    await typePin(fixture, el, PIN);
    await until(fixture, () => !!el.textContent?.includes('Sign out of this tablet'));
    tap(el, 'button', 'Sign out of this tablet');
    await until(fixture, () => !!el.textContent?.includes('enter a new setup code from Jomz'));
    tap(el, 'button', 'Sign out');
    await until(fixture, () => left);
    expect(signedOut).toEqual([SITE.userId]);
  }, 60_000);

  it('looks again for a tablet PIN just set on a phone before saying there is none', async () => {
    const { r } = await books();
    const { fixture, el, state } = mount(TabletPage, r.get(), SITE);
    const page = fixture.componentInstance as TabletPage;
    const pin = await newPinHash(PIN);
    // The owner set their tablet PIN on their phone; it reaches the tablet on its next sync.
    (page.books as any).sync = async () => {
      const c = applyCommand(state(), { id: 'cmd-owner-pin-01', type: 'set_pin', at: new Date().toISOString(), payload: { kind: 'staff', ...pin } }, OWNER, null);
      if (c.ok) state.set(applyChanges(state(), c.changes));
    };
    await until(fixture, () => !!el.textContent?.includes('Manager'));
    tap(el, 'button', 'Manager');
    await until(fixture, () => !!el.textContent?.includes('Nanay'));
    tap(el, 'button.pick', 'Nanay');
    await until(fixture, () => !!el.textContent?.includes('enter your tablet PIN'));
    expect(el.textContent).not.toContain('has no tablet PIN yet');
  }, 60_000);

  it('lets the manager add a loader who picks their own PIN and accepts the rate', async () => {
    const { r } = await books();
    const { fixture, el, submitted, state } = mount(TabletPage, r.get(), SITE);
    await until(fixture, () => !!el.textContent?.includes('Manager'));
    tap(el, 'button', 'Manager');
    await until(fixture, () => !!el.textContent?.includes('Mang Ramon'));
    // The owner has no tablet PIN yet.
    tap(el, 'button.pick', 'Nanay');
    await until(fixture, () => !!el.textContent?.includes('has no tablet PIN yet'));
    expect(el.textContent).toContain('not the phone PIN');
    tap(el, 'button', 'OK');
    await until(fixture, () => !!el.textContent?.includes('Manager'));
    tap(el, 'button', 'Manager');
    await until(fixture, () => !!el.textContent?.includes('Mang Ramon'));
    tap(el, 'button.pick', 'Mang Ramon');
    await until(fixture, () => !!el.textContent?.includes('enter your tablet PIN'));
    await typePin(fixture, el, PIN);
    await until(fixture, () => !!el.textContent?.includes('Add a loader'));
    tap(el, 'button', 'Add a loader');
    await until(fixture, () => !!el.querySelector('input.search'));
    const box = el.querySelector('input.search') as HTMLInputElement;
    box.value = 'Carlo Reyes';
    box.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    tap(el, 'button', 'Next');
    await until(fixture, () => !!el.textContent?.includes('Usual rate: ₱500.00 a day'));
    tap(el, 'button', 'Usual rate');
    await until(fixture, () => !!el.textContent?.includes('Add Carlo Reyes as a loader at ₱500.00 a day.'));
    tap(el, 'button', 'Yes');
    await until(fixture, () => !!el.textContent?.includes('Carlo Reyes, pick your own 4-number PIN'));
    await typePin(fixture, el, '1234');
    await until(fixture, () => !!el.textContent?.includes('harder to guess'));
    await typePin(fixture, el, '7391');
    await until(fixture, () => !!el.textContent?.includes('Type the same PIN again'));
    await typePin(fixture, el, '7391');
    await until(fixture, () => !!el.textContent?.includes('I, Carlo Reyes, accept to be paid ₱500.00 for each day'));
    expect(submitted.map((s) => s.type)).toEqual(['add_worker', 'set_pin']);
    const carlo = state().worker.find((w) => w.name === 'Carlo Reyes')!;
    expect(carlo.createdBy).toBe(MANAGER.userId);
    expect(state().pin.find((p) => p.id === carlo.id)?.hash).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // The PIN itself was never sent.
    expect(JSON.stringify(submitted)).not.toContain('7391');
  }, 60_000);
});

describe('Weekly pay sheet', () => {
  it('shows days × rate minus the advance, and pays with one tap', async () => {
    const { r, ben } = await books();
    const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    // Two days this week, if this week has two days so far; else last week.
    r.run(SITE, 'time_log', { workerId: ben, type: 'in' }, `${today}T00:00:00.000Z`);
    const adv = r.run(OWNER, 'advance_create', { partyType: 'worker', partyId: ben, amountCents: 200_00, dueDate: '2099-01-31', repayment: 'pay' }, ago(10));
    r.run(OWNER, 'advance_sign', { advanceId: adv, termsText: 'Ben borrows ₱200.00', borrowerSignature: SIG, ownerSignature: SIG }, ago(10));
    const { fixture, el, submitted } = mount(PayPage, r.get(), MANAGER);
    await until(fixture, () => !!el.textContent?.includes('Ben Cruz'));
    expect(el.textContent).toContain('1 day(s), earned ₱500.00');
    expect(el.textContent).toContain('Advance taken off ₱200.00');
    expect(el.textContent).toContain('To pay now: ₱300.00');
    tap(el, 'button', 'Pay Ben Cruz');
    await until(fixture, () => !!el.textContent?.includes('Pay Ben Cruz ₱300.00 in cash'));
    tap(el, 'button.yes', 'Yes');
    await until(fixture, () => !!el.textContent?.includes('Paid for this week'));
    expect(submitted[0]).toMatchObject({ type: 'pay_week', payload: { workerId: ben, advanceDeductCents: 200_00 } });
  });
});

describe('Owners delete extra pay', () => {
  it('erases an extra pay after a reason, so the week owes only the day rate again', async () => {
    const { r, ben } = await books();
    const today = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
    r.run(SITE, 'time_log', { workerId: ben, type: 'in' }, `${today}T00:00:00.000Z`);
    r.run(OWNER, 'pay_adjust', { workerId: ben, date: today, amountCents: 150_00, reason: 'Heavy truck' }, `${today}T00:30:00.000Z`);
    const mgr = mount(PayPage, r.get(), MANAGER);
    await until(mgr.fixture, () => !!mgr.el.textContent?.includes('Ben Cruz'));
    expect(mgr.el.textContent).not.toContain('Extra ₱150.00');
    TestBed.resetTestingModule();
    const { fixture, el, state, submitted } = mount(PayPage, r.get(), OWNER);
    await until(fixture, () => !!el.textContent?.includes('To pay now: ₱650.00'));
    tap(el, '.pair button', 'Delete');
    await until(fixture, () => !!el.textContent?.includes('This can’t be undone.'));
    expect((Array.from(el.querySelectorAll('button.yes'))[0] as HTMLButtonElement).disabled).toBe(true);
    const box = el.querySelector('input') as HTMLInputElement;
    box.value = 'Was not heavy';
    box.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    tap(el, 'button.yes', 'Yes, delete');
    await until(fixture, () => !!el.textContent?.includes('To pay now: ₱500.00'));
    expect(submitted[0]).toMatchObject({ type: 'erase', payload: { target: 'pay_adjustment', reason: 'Was not heavy' } });
    expect(state().pay_adjustment).toHaveLength(0);
    expect(state().deletion_log[0]).toMatchObject({ tableName: 'pay_adjustment', reason: 'Was not heavy' });
  });
});

describe('Signing an advance with interest', () => {
  it('shows the interest, the yearly rate and the total before anyone signs', async () => {
    const r = runner(baseState());
    r.run(OWNER, 'cash_in', { category: 'capital_in', amountCents: 50_000_00 }, ago(1));
    const pedro = r.run(OWNER, 'add_farmer', { name: 'Pedro Santos' }, ago(1));
    const due = new Date(Date.now() + 8 * 3600000 + 30 * 86400000).toISOString().slice(0, 10);
    const adv = r.run(OWNER, 'advance_create', { partyType: 'farmer', partyId: pedro, amountCents: 3_000_00, dueDate: due, repayment: 'sales' }, new Date().toISOString());
    const { fixture, el } = mount(SignPage, r.get(), OWNER);
    fixture.componentRef.setInput('id', adv);
    await until(fixture, () => !!el.textContent?.includes('Add interest to this advance?'));
    tap(el, 'button', 'Interest per month');
    await until(fixture, () => !!el.querySelector('input.num'));
    const box = el.querySelector('input.num') as HTMLInputElement;
    box.value = '2';
    box.dispatchEvent(new Event('input'));
    await until(fixture, () => !!el.textContent?.includes('Total to pay back'));
    // ₱3,000 at 2% a month for 30 days = ₱60; 24% a year, which shows the caution.
    expect(el.textContent).toContain('₱60.00');
    expect(el.textContent).toContain('₱3,060.00');
    expect(el.textContent).toContain('24%');
    expect(el.textContent).not.toContain('This rate is high');
    box.value = '3';
    box.dispatchEvent(new Event('input'));
    await until(fixture, () => !!el.textContent?.includes('This rate is high'));
    tap(el, 'button', 'Next');
    await until(fixture, () => !!el.querySelector('.terms'));
    const terms = el.querySelector('.terms')!.textContent!;
    expect(terms).toContain('Interest is 3% per month (simple yearly rate 36%)');
    expect(terms).toContain('The total of ₱3,090.00 will be paid back by deductions from copra sales');
  });
});
