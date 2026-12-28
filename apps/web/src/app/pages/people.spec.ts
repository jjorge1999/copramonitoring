import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { applyChanges, applyCommand, emptyState, type Actor, type CommandType, type State } from '@copra/core';
import { BooksService } from '../core/books.service';
import { I18n } from '../core/i18n';
import { SessionService } from '../core/session.service';
import { FarmerPage, FarmersPage } from './farmers.page';
import { WorkersPage } from './workers.page';

const OWNER: Actor = { userId: 'u-owner', role: 'owner', deviceCode: 'D1' };
const MANAGER: Actor = { userId: 'u-mgr', role: 'manager', deviceCode: 'D2' };

let seq = 0;
function start() {
  let s = emptyState();
  s.app_user = [
    { id: OWNER.userId, name: 'Nanay', role: 'owner', disabledAt: null, createdAt: '2026-12-01T00:00:00Z' },
    { id: MANAGER.userId, name: 'Mang Ramon', role: 'manager', disabledAt: null, createdAt: '2026-12-01T00:00:00Z' },
  ];
  const run = (actor: Actor, type: CommandType, payload: Record<string, unknown>) => {
    const id = `cmd-pp-${String(++seq).padStart(6, '0')}`;
    const r = applyCommand(s, { id, type, at: new Date(Date.now() - 3600_000).toISOString(), payload }, actor, null);
    if (!r.ok) throw new Error(`${type}: ${r.error}`);
    s = applyChanges(s, r.changes);
    return id;
  };
  const pedro = run(OWNER, 'add_farmer', { name: 'Pedro Santos' });
  const rudy = run(OWNER, 'add_worker', { name: 'Rudy', kind: 'hauler', rateCents: 20 });
  return { state: s, pedro, rudy };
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
      const id = `cmd-ppu-${String(++seq).padStart(6, '0')}`;
      const r = applyCommand(state(), { id, type, at: new Date().toISOString(), payload }, actor, null);
      if (!r.ok) return { ok: false, error: r.error };
      state.set(applyChanges(state(), r.changes));
      submitted.push(type);
      return { ok: true, id };
    },
  };
  const fakeSession = { me: signal({ id: actor.userId, name: 'x', role: actor.role, deviceCode: actor.deviceCode }), isOwner: signal(actor.role === 'owner') };
  TestBed.configureTestingModule({
    imports: [component as any],
    providers: [provideRouter([]), { provide: BooksService, useValue: fakeBooks }, { provide: SessionService, useValue: fakeSession }],
  });
  TestBed.inject(I18n).setLang('en');
  const fixture = TestBed.createComponent(component);
  for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const press = async (label: string) => {
    const b = Array.from(el.querySelectorAll('button')).find((x) => x.textContent?.trim().startsWith(label)) as HTMLElement | undefined;
    if (!b) throw new Error(`no button ${label}: ${el.textContent}`);
    b.click();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  return { fixture, el, state, submitted, press };
}

describe('removing a farmer', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('takes one confirm on the farmer page, then lists them under Removed, and brings them back', async () => {
    const b = start();
    const { el, state, press } = mount(FarmerPage, b.state, OWNER, { id: b.pedro });
    await press('Remove Pedro Santos');
    expect(el.textContent).toContain('Every ticket and advance stays in the records and reports');
    await press('Remove Pedro Santos');
    expect(state().farmer[0]).toMatchObject({ removedBy: OWNER.userId });
    expect(el.textContent).toContain('Removed by Nanay');
    await press('Bring back');
    expect(state().farmer[0]!.removedAt).toBeNull();
  });

  it('shows the farmers list without removed farmers, and them below under Removed', () => {
    const b = start();
    b.state.farmer[0] = { ...b.state.farmer[0]!, removedAt: new Date().toISOString(), removedBy: OWNER.userId };
    const { el } = mount(FarmersPage, b.state, OWNER);
    const lists = el.querySelectorAll('ul.rows');
    expect(lists[0]!.textContent).not.toContain('Pedro Santos');
    expect(lists[1]!.textContent).toContain('Pedro Santos');
    expect(lists[1]!.textContent).toContain('Removed by Nanay');
  });

  it('is not offered to the manager', () => {
    const b = start();
    const { el } = mount(FarmerPage, b.state, MANAGER, { id: b.pedro });
    expect(el.textContent).not.toContain('Remove Pedro');
  });

  it('says plainly why a farmer with an advance cannot be removed yet', async () => {
    const b = start();
    const s = applyChanges(b.state, (applyCommand(b.state, { id: 'cmd-pp-adv', type: 'advance_create', at: new Date().toISOString(), payload: { partyType: 'farmer', partyId: b.pedro, amountCents: 1_000_00, dueDate: '2099-01-01', repayment: 'cash' } }, OWNER, null) as any).changes);
    const { el, press, state } = mount(FarmerPage, s, OWNER, { id: b.pedro });
    await press('Remove Pedro Santos');
    expect(el.textContent).toContain('Pedro Santos can’t be removed yet.');
    expect(el.textContent).toContain('still have an advance that is not finished');
    // No Remove button that could only fail: just Back.
    await expect(press('Remove Pedro Santos')).rejects.toThrow('no button');
    await press('Back');
    expect(state().farmer[0]!.removedAt).toBeNull();
  });
});

describe('removing a worker', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('lets the manager remove a worker and bring them back', async () => {
    const b = start();
    const { el, state, press, submitted } = mount(WorkersPage, b.state, MANAGER);
    await press('Remove Rudy');
    expect(el.textContent).toContain('Their days and pay stay in the records and reports');
    await press('Remove Rudy');
    expect(state().worker[0]).toMatchObject({ removedBy: MANAGER.userId });
    expect(el.textContent).toContain('Removed by Mang Ramon');
    await press('Bring back');
    expect(submitted).toEqual(['remove_worker', 'restore_worker']);
  });

  it('says a hauler still owed hauling pay can’t be removed yet, with the amount and a way to pay', async () => {
    const b = start();
    const s = { ...b.state, purchase: [{ id: 'p-1', haulerId: b.rudy, grossG: 500_000, haulCents: 100_00, voidedAt: null } as any] };
    const { el, press, submitted } = mount(WorkersPage, s, MANAGER);
    await press('Remove Rudy');
    expect(el.textContent).toContain('Rudy can’t be removed yet.');
    expect(el.textContent).toContain('Rudy is still owed ₱100.00 for hauling. Pay Rudy on the pay sheet first, then remove.');
    const pay = Array.from(el.querySelectorAll('a')).find((a) => a.textContent?.includes('Pay Rudy now'));
    expect(pay?.getAttribute('href')).toBe('/pay');
    await expect(press('Remove Rudy')).rejects.toThrow('no button');
    await press('Back');
    expect(submitted).toEqual([]);
  });
});
