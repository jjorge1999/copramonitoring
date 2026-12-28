import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { advanceBalances, applyChanges, applyCommand, emptyState, holderBalance, type Actor, type CommandType, type State } from '@copra/core';
import { BooksService } from '../core/books.service';
import { I18n } from '../core/i18n';
import { SessionService } from '../core/session.service';
import { FarmerPage } from './farmers.page';
import { ListPage } from './list.page';
import { PaidBackPage } from './paid-back.page';

const OWNER: Actor = { userId: 'u-owner', role: 'owner', deviceCode: 'D1' };
const MANAGER: Actor = { userId: 'u-mgr', role: 'manager', deviceCode: 'D2' };
const SIG = 'data:image/png;base64,' + 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='.repeat(2);

let seq = 0;
/** Pedro has a signed ₱1,000.00 advance, to be paid back in cash. */
function start() {
  let s = emptyState();
  s.app_user = [
    { id: OWNER.userId, name: 'Nanay', role: 'owner', disabledAt: null, createdAt: '2026-12-01T00:00:00Z' },
    { id: MANAGER.userId, name: 'Mang Ramon', role: 'manager', disabledAt: null, createdAt: '2026-12-01T00:00:00Z' },
  ];
  const run = (actor: Actor, type: CommandType, payload: Record<string, unknown>) => {
    const id = `cmd-pb-${String(++seq).padStart(6, '0')}`;
    const r = applyCommand(s, { id, type, at: new Date(Date.now() - 3600_000).toISOString(), payload }, actor, null);
    if (!r.ok) throw new Error(`${type}: ${r.error}`);
    s = applyChanges(s, r.changes);
    return id;
  };
  const pedro = run(OWNER, 'add_farmer', { name: 'Pedro Santos' });
  run(OWNER, 'cash_in', { category: 'capital_in', amountCents: 50_000_00 });
  const adv = run(OWNER, 'advance_create', { partyType: 'farmer', partyId: pedro, amountCents: 1_000_00, dueDate: '2099-01-01', repayment: 'cash' });
  run(OWNER, 'advance_sign', { advanceId: adv, termsText: 'Total due ₱1,000.00', borrowerSignature: SIG, ownerSignature: SIG });
  return { state: s, pedro, adv };
}

function mount<T>(component: new (...a: any[]) => T, begin: State, actor: Actor, inputs: Record<string, unknown> = {}) {
  const state = signal(begin);
  const submitted: string[] = [];
  const fakeBooks = {
    state: computed(() => state()),
    outbox: signal([]),
    problems: signal([]),
    lastSync: signal(null),
    online: signal(true),
    submit: async (type: CommandType, payload: Record<string, unknown>) => {
      const id = `cmd-pbu-${String(++seq).padStart(6, '0')}`;
      const r = applyCommand(state(), { id, type, at: new Date().toISOString(), payload }, actor, null);
      if (!r.ok) return { ok: false, error: r.error };
      state.set(applyChanges(state(), r.changes));
      submitted.push(type);
      return { ok: true, id };
    },
  };
  const name = actor.role === 'owner' ? 'Nanay' : 'Mang Ramon';
  const fakeSession = { me: signal({ id: actor.userId, name, role: actor.role, deviceCode: actor.deviceCode }), isOwner: signal(actor.role === 'owner') };
  TestBed.configureTestingModule({
    imports: [component as any],
    providers: [provideRouter([]), { provide: BooksService, useValue: fakeBooks }, { provide: SessionService, useValue: fakeSession }],
  });
  TestBed.inject(I18n).setLang('en');
  const fixture = TestBed.createComponent(component);
  for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    await fixture.whenStable();
    fixture.detectChanges();
  };
  const press = async (label: string) => {
    const b = Array.from(el.querySelectorAll('button')).find((x) => x.textContent?.trim().startsWith(label)) as HTMLButtonElement | undefined;
    if (!b) throw new Error(`no button ${label}: ${el.textContent}`);
    b.click();
    await settle();
  };
  const type = async (text: string) => {
    const box = el.querySelector('input') as HTMLInputElement;
    box.value = text;
    box.dispatchEvent(new Event('input'));
    await settle();
  };
  return { fixture, el, state, submitted, press, type, settle };
}

describe('paid back in cash', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('starts at what is still owed, reads it back, and saves it as cash the person holds', async () => {
    const b = start();
    const { el, press, state, settle } = mount(PaidBackPage, b.state, MANAGER, { id: b.adv });
    await settle();
    expect(el.textContent).toContain('Pedro Santos still owes ₱1,000.00.');
    expect((el.querySelector('input') as HTMLInputElement).value).toBe('1000');
    await press('Next');
    expect(el.textContent).toContain('Pedro Santos paid back ₱1,000.00 in cash.');
    expect(el.textContent).toContain('Fully paid');
    await press('Yes');
    expect(el.textContent).toContain('Saved');
    const now = new Date().toISOString();
    expect(advanceBalances(state(), now).find((x) => x.advance.id === b.adv)!.balanceCents).toBe(0);
    expect(holderBalance(state().money_entry, MANAGER.userId)).toBe(1_000_00);
  });

  it('takes part of it and says what is still owed', async () => {
    const b = start();
    const { el, press, type, state, settle } = mount(PaidBackPage, b.state, OWNER, { id: b.adv });
    await settle();
    await type('300');
    await press('Next');
    expect(el.textContent).toContain('Pedro Santos paid back ₱300.00 in cash.');
    expect(el.textContent).toContain('₱700.00');
    await press('Yes');
    expect(advanceBalances(state(), new Date().toISOString()).find((x) => x.advance.id === b.adv)!.balanceCents).toBe(700_00);
  });

  it('will not take more than is owed', async () => {
    const b = start();
    const { el, type, settle } = mount(PaidBackPage, b.state, OWNER, { id: b.adv });
    await settle();
    await type('1500');
    expect(el.textContent).toContain('That is more than ₱1,000.00, which is all that is owed.');
    const next = Array.from(el.querySelectorAll('button')).find((x) => x.textContent?.trim() === 'Next') as HTMLButtonElement;
    expect(next.disabled).toBe(true);
  });

  it('shows a Paid back button on the advances list and the farmer statement while something is owed', async () => {
    const b = start();
    const list = mount(ListPage, b.state, MANAGER, { kind: 'advances' });
    const link = Array.from(list.el.querySelectorAll('a')).find((a) => a.textContent?.trim() === 'Paid back');
    expect(link?.getAttribute('href')).toBe(`/paid-back/${b.adv}`);
    TestBed.resetTestingModule();
    const farmer = mount(FarmerPage, b.state, OWNER, { id: b.pedro });
    const link2 = Array.from(farmer.el.querySelectorAll('a')).find((a) => a.textContent?.trim() === 'Paid back');
    expect(link2?.getAttribute('href')).toBe(`/paid-back/${b.adv}?from=${b.pedro}`);
  });

  it('opened from a farmer statement, goes back there: Back is a step, and Done leads to the statement', async () => {
    const b = start();
    const { el, press, settle } = mount(PaidBackPage, b.state, OWNER, { id: b.adv, from: b.pedro });
    await settle();
    // Back is the page's own step (to the statement), not the trail's link to Advances.
    expect(el.querySelector('button.top-back')).not.toBeNull();
    await press('Next');
    await press('Yes');
    const st = Array.from(el.querySelectorAll('a')).find((a) => a.textContent?.includes('Statement for Pedro Santos'));
    expect(st?.getAttribute('href')).toBe(`/farmer/${b.pedro}`);
  });

  it('has no Paid back button once the advance is fully paid', async () => {
    const b = start();
    const r = applyCommand(b.state, { id: 'cmd-pb-full', type: 'advance_repay_cash', at: new Date().toISOString(), payload: { advanceId: b.adv, amountCents: 1_000_00 } }, OWNER, null) as any;
    const s = applyChanges(b.state, r.changes);
    const list = mount(ListPage, s, OWNER, { kind: 'advances' });
    expect(Array.from(list.el.querySelectorAll('a')).some((a) => a.textContent?.trim() === 'Paid back')).toBe(false);
    expect(list.el.textContent).toContain('Fully paid');
  });
});
