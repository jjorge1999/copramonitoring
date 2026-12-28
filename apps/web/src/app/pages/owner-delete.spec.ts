import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { advanceBalances, applyChanges, applyCommand, emptyState, holderBalance, type Actor, type CommandType, type State } from '@copra/core';
import { BooksService } from '../core/books.service';
import { I18n } from '../core/i18n';
import { SessionService } from '../core/session.service';
import { ListPage } from './list.page';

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

function withEntries() {
  const b = start();
  const run = (actor: Actor, type: CommandType, payload: Record<string, unknown>) => {
    const id = `cmd-pb-${String(++seq).padStart(6, '0')}`;
    const r = applyCommand(b.state, { id, type, at: new Date(Date.now() - 1800_000).toISOString(), payload }, actor, null) as any;
    if (!r.ok) throw new Error(`${type}: ${r.error}`);
    b.state = applyChanges(b.state, r.changes);
    return id;
  };
  run(OWNER, 'set_buy_price', { centsPerKg: 45_00 });
  const p1 = run(MANAGER, 'purchase', { ticketNo: 'D2-000001', farmerId: b.pedro, grossKg: 500, moisturePct: 6, priceCentsPerKg: 45_00 });
  const p2 = run(MANAGER, 'purchase', { ticketNo: 'D2-000002', farmerId: b.pedro, grossKg: 100, moisturePct: 6, priceCentsPerKg: 45_00 });
  const pay = run(OWNER, 'advance_repay_cash', { advanceId: b.adv, amountCents: 300_00 });
  return { ...b, p1, p2, pay };
}

describe('owners delete chosen entries', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('deletes only the ticked purchase, after a read-back, and the stock and cash follow', async () => {
    const b = withEntries();
    const { el, press, state, settle, type } = mount(ListPage, b.state, OWNER, { kind: 'purchases' });
    const now = new Date().toISOString();
    const managerCash = holderBalance(state().money_entry, MANAGER.userId);
    await press('Select entries to delete');
    const boxes = Array.from(el.querySelectorAll('.pick-box')) as HTMLInputElement[];
    expect(boxes).toHaveLength(2);
    // Both entries share a time, so find the 500 kg one by its ticket rather than its place.
    const row = Array.from(el.querySelectorAll('.rows li')).find((li) => li.textContent!.includes('D2-000001'))!;
    (row.querySelector('.pick-box') as HTMLInputElement).click();
    await settle();
    await press('Delete 1 selected');
    expect(el.textContent).toContain('Delete these 1 for good?');
    expect(el.textContent).toContain('This can’t be undone.');
    expect(el.textContent).toContain('D2-000001 · Pedro Santos');
    expect(el.textContent).not.toContain('D2-000002 · Pedro Santos');
    // No reason, no delete.
    const yes = Array.from(el.querySelectorAll('button')).find((x) => x.textContent?.trim() === 'Yes, delete') as HTMLButtonElement;
    expect(yes.disabled).toBe(true);
    expect(el.textContent).toContain('Type why first.');
    await type('Typed twice');
    await press('Yes, delete');
    expect(el.textContent).toContain('Deleted 1.');
    // Gone from the books for good; only the deletion log keeps a note of it.
    expect(state().purchase.find((p) => p.id === b.p1)).toBeUndefined();
    expect(state().purchase.find((p) => p.id === b.p2)).toBeDefined();
    expect(state().deletion_log).toHaveLength(1);
    expect(state().deletion_log[0]).toMatchObject({ tableName: 'purchase', reason: 'Typed twice', deletedBy: OWNER.userId });
    // The ₱22,500 the manager paid comes back to the manager's cash.
    expect(holderBalance(state().money_entry, MANAGER.userId)).toBe(managerCash + 22_500_00);
    await press('Done');
    expect(el.textContent).not.toContain('D2-000001');
    expect(el.textContent).toContain('D2-000002');
    void now;
  });

  it('deletes a cash payback, which puts it back on the advance', async () => {
    const b = withEntries();
    const { el, press, state, settle, type } = mount(ListPage, b.state, OWNER, { kind: 'cash' });
    await press('Select entries to delete');
    const rows = Array.from(el.querySelectorAll('ul.rows li'));
    const payRow = rows.find((li) => li.textContent?.includes('+₱300.00'))!;
    (payRow.querySelector('.pick-box') as HTMLInputElement).click();
    await settle();
    await press('Delete 1 selected');
    await type('Not paid yet');
    await press('Yes, delete');
    expect(advanceBalances(state(), new Date().toISOString())[0]!.balanceCents).toBe(1_000_00);
  });

  it('deletes trucking paid at loading on its own, which puts the money back in the truck’s profit', async () => {
    const b = withEntries();
    const buyer = applyCommand(b.state, { id: 'cmd-pb-buyer', type: 'add_buyer', at: new Date(Date.now() - 1700_000).toISOString(), payload: { name: 'Mill A' } }, OWNER, null) as any;
    b.state = applyChanges(b.state, buyer.changes);
    const load = applyCommand(b.state, { id: 'cmd-pb-load', type: 'delivery_load', at: new Date(Date.now() - 1600_000).toISOString(), payload: { ticketNo: 'D1-000009', buyerId: 'cmd-pb-buyer', loadedKg: 500, haulingCents: 2_000_00 } }, OWNER, null) as any;
    b.state = applyChanges(b.state, load.changes);
    const { el, press, state, settle, type } = mount(ListPage, b.state, OWNER, { kind: 'cash' });
    await press('Select entries to delete');
    const row = Array.from(el.querySelectorAll('ul.rows li')).find((li) => li.textContent?.includes('−₱2,000.00'))!;
    (row.querySelector('.pick-box') as HTMLInputElement).click();
    await settle();
    await press('Delete 1 selected');
    await type('Trucking was free');
    await press('Yes, delete');
    expect(el.textContent).toContain('Deleted 1.');
    expect(state().delivery[0]!.haulingCents).toBe(0);
    expect(state().money_entry.some((e) => e.category === 'hauling')).toBe(false);
  });

  it('is not offered to the manager, and owners see what was deleted, by whom and why', async () => {
    const b = withEntries();
    const mgr = mount(ListPage, b.state, MANAGER, { kind: 'purchases' });
    expect(Array.from(mgr.el.querySelectorAll('button')).some((x) => x.textContent?.includes('Select entries to delete'))).toBe(false);
    expect(Array.from(mgr.el.querySelectorAll('button')).some((x) => /mistake/i.test(x.textContent ?? ''))).toBe(false);
    TestBed.resetTestingModule();
    const r = applyCommand(b.state, { id: 'cmd-pb-del', type: 'erase', at: new Date().toISOString(), payload: { target: 'purchase', targetId: b.p1, reason: 'wrong farmer' } }, OWNER, null) as any;
    const s = applyChanges(b.state, r.changes);
    const log = mount(ListPage, s, OWNER, { kind: 'deleted' });
    expect(log.el.textContent).toContain('Purchase · D2-000001 · Pedro Santos');
    expect(log.el.textContent).toContain('deleted by Nanay');
    expect(log.el.textContent).toContain('wrong farmer');
    TestBed.resetTestingModule();
    const mlog = mount(ListPage, s, MANAGER, { kind: 'deleted' });
    expect(mlog.el.textContent).not.toContain('D2-000001');
  });
});
