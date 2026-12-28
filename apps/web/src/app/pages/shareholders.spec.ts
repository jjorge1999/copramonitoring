import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { allDeliveryShares, applyChanges, applyCommand, emptyState, holderBalance, shareholderBalances, type Actor, type CommandType, type State } from '@copra/core';
import { BooksService } from '../core/books.service';
import { I18n } from '../core/i18n';
import { SessionService } from '../core/session.service';
import { DeliveryPage } from './delivery.page';
import { SharePayPage } from './share-pay.page';
import { ShareholdersPage } from './shareholders.page';

const OWNER: Actor = { userId: 'u-owner', role: 'owner', deviceCode: 'D1' };
const MANAGER: Actor = { userId: 'u-mgr', role: 'manager', deviceCode: 'D2' };

let seq = 0;
/** One truck of 1,000 kg bought at ₱45 and sold for receivedCents, ₱2,000 trucking. */
function start(receivedCents = 60_000_00) {
  let s = emptyState();
  s.app_user = [
    { id: OWNER.userId, name: 'Nanay', role: 'owner', disabledAt: null, createdAt: '2026-12-01T00:00:00Z' },
    { id: MANAGER.userId, name: 'Mang Ramon', role: 'manager', disabledAt: null, createdAt: '2026-12-01T00:00:00Z' },
  ];
  let minutes = 300;
  const run = (actor: Actor, type: CommandType, payload: Record<string, unknown>) => {
    const id = `cmd-sh-${String(++seq).padStart(6, '0')}`;
    const r = applyCommand(s, { id, type, at: new Date(Date.now() - --minutes * 60_000).toISOString(), payload }, actor, null);
    if (!r.ok) throw new Error(`${type}: ${r.error}`);
    s = applyChanges(s, r.changes);
    return id;
  };
  run(OWNER, 'cash_in', { category: 'capital_in', amountCents: 100_000_00 });
  run(OWNER, 'set_buy_price', { centsPerKg: 45_00 });
  const pedro = run(OWNER, 'add_farmer', { name: 'Pedro Santos' });
  const mill = run(OWNER, 'add_buyer', { name: 'Mill A' });
  const tito = run(OWNER, 'add_shareholder', { name: 'Tito Ben' });
  const tatay = run(OWNER, 'add_shareholder', { name: 'Tatay' });
  return { get state() { return s; }, run, pedro, mill, tito, tatay, truck: () => {
    run(OWNER, 'purchase', { ticketNo: 'D1-000001', farmerId: pedro, grossKg: 1000, moisturePct: 6, priceCentsPerKg: 45_00 });
    const d = run(OWNER, 'delivery_load', { ticketNo: 'D1-000101', buyerId: mill, loadedKg: 1000, haulingCents: 2_000_00 });
    run(OWNER, 'delivery_settle', { deliveryId: d, buyerGrossKg: 1000, buyerMoisturePct: 6, priceCentsPerKg: 60_00, receivedCents });
    return d;
  } };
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

describe('shareholders', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('lets an owner set fixed and percent shares with a read-back, then shows what each is owed', async () => {
    const b = start();
    const { el, press, state, settle, fixture } = mount(ShareholdersPage, b.state, OWNER);
    expect(el.textContent).toContain('Shares are not set yet.');
    await press('Change shares');
    // Tito Ben: fixed ₱1,000 per truck; Tatay: 100% of the rest.
    const segs = () => Array.from(el.querySelectorAll('.share-edit')) as HTMLElement[];
    (Array.from(segs()[1]!.querySelectorAll('button')).find((x) => x.textContent!.includes('Fixed')) as HTMLButtonElement).click();
    await settle();
    (Array.from(segs()[0]!.querySelectorAll('button')).find((x) => x.textContent!.includes('Percent')) as HTMLButtonElement).click();
    await settle();
    const nums = () => Array.from(el.querySelectorAll('.share-edit input')) as HTMLInputElement[];
    // Rows are by name: Tatay first, then Tito Ben.
    nums()[0]!.value = '90';
    nums()[0]!.dispatchEvent(new Event('input'));
    nums()[1]!.value = '1000';
    nums()[1]!.dispatchEvent(new Event('input'));
    await settle();
    expect(el.textContent).toContain('Percents add up to 90%. They must add up to 100%.');
    nums()[0]!.value = '100';
    nums()[0]!.dispatchEvent(new Event('input'));
    await settle();
    await press('Next');
    expect(el.textContent).toContain('From each truck settled from now on:');
    expect(el.textContent).toContain('₱1,000.00 first');
    expect(el.textContent).toContain('100% of the rest');
    await press('Yes');
    fixture.detectChanges();
    expect(state().share_rule).toHaveLength(2);
    expect(el.textContent).toContain('₱1,000.00 per truck');
    expect(el.textContent).toContain('100% of what is left');
  });

  it('shows the split on the truck slip and asks owners about fixed shares when a truck loses money', async () => {
    const b = start(46_000_00); // −₱1,000 profit
    b.run(OWNER, 'set_shares', { lines: [{ shareholderId: b.tito, kind: 'fixed', fixedCents: 1_000_00 }, { shareholderId: b.tatay, kind: 'percent', percentBp: 10000 }] });
    const d = b.truck();
    const { el, press, state } = mount(DeliveryPage, b.state, OWNER, { id: d });
    expect(el.textContent).toContain('Shares from this truck');
    expect(el.textContent).toContain('no percent shares from it');
    expect(el.textContent).toContain('Fixed shares are paid for this truck.');
    await press('No, not this truck');
    expect(allDeliveryShares(state()).get(d)!.totalCents).toBe(0);
    expect(el.textContent).toContain('Fixed shares are not paid for this truck (Nanay chose).');
    TestBed.resetTestingModule();
    // The manager sees the split but no choice.
    const m = mount(DeliveryPage, state(), MANAGER, { id: d });
    expect(m.el.textContent).toContain('Shares from this truck');
    expect(m.el.textContent).not.toContain('Pay the fixed shares anyway?');
  });

  it('pays a shareholder out of the owner’s cash, prefilled with what is owed', async () => {
    const b = start();
    b.run(OWNER, 'set_shares', { lines: [{ shareholderId: b.tito, kind: 'fixed', fixedCents: 1_000_00 }, { shareholderId: b.tatay, kind: 'percent', percentBp: 10000 }] });
    b.truck();
    const list = mount(ShareholdersPage, b.state, OWNER);
    expect(list.el.textContent).toContain('₱12,000.00'); // Tatay is owed the rest of the ₱13,000
    expect(list.el.textContent).toContain('₱1,000.00 per truck');
    TestBed.resetTestingModule();
    const cash = holderBalance(b.state.money_entry, OWNER.userId);
    const { el, press, state } = mount(SharePayPage, b.state, OWNER, { id: b.tatay });
    expect((el.querySelector('input') as HTMLInputElement).value).toBe('12000');
    await press('Next');
    expect(el.textContent).toContain('You gave Tatay ₱12,000.00 of their share, from your cash.');
    await press('Yes');
    expect(el.textContent).toContain('Saved.');
    expect(holderBalance(state().money_entry, OWNER.userId)).toBe(cash - 12_000_00);
    expect(shareholderBalances(state()).find((x) => x.shareholderId === b.tatay)!.owedCents).toBe(0);
  });
});
