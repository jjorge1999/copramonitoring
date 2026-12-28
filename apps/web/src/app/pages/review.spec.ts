import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { applyChanges, applyCommand, emptyState, type Actor, type CommandType, type State } from '@copra/core';
import { BooksService } from '../core/books.service';
import { I18n } from '../core/i18n';
import { SessionService } from '../core/session.service';
import { ApprovalsPage } from './approvals.page';
import { ChecksPage } from './checks.page';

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
    const r = applyCommand(s, { id: `cmd-rv-${++seq}`, type, at: new Date(Date.now() - 60_000).toISOString(), payload }, actor, null);
    if (!r.ok) throw new Error(`${type}: ${r.error}`);
    s = applyChanges(s, r.changes);
  };
  run(OWNER, 'set_buy_price', { centsPerKg: 45_00 });
  run(MANAGER, 'set_buy_price', { centsPerKg: 48_00 });
  return s;
}

function mount<T>(component: new (...a: any[]) => T, begin: State, problems: unknown[] = []) {
  const state = signal(begin);
  const submitted: { type: string; payload: Record<string, unknown> }[] = [];
  const fakeBooks = {
    state: computed(() => state()),
    outbox: signal([]),
    problems: signal(problems),
    dismissProblem: async () => {},
    submit: async (type: CommandType, payload: Record<string, unknown>) => {
      const r = applyCommand(state(), { id: `cmd-rvu-${++seq}`, type, at: new Date().toISOString(), payload }, OWNER, null);
      if (!r.ok) return { ok: false, error: r.error };
      state.set(applyChanges(state(), r.changes));
      submitted.push({ type, payload });
      return { ok: true, id: 'x' };
    },
  };
  TestBed.configureTestingModule({
    imports: [component as any],
    providers: [provideRouter([]), { provide: BooksService, useValue: fakeBooks }, { provide: SessionService, useValue: { me: signal({ id: OWNER.userId, role: 'owner' }), isOwner: signal(true) } }],
  });
  TestBed.inject(I18n).setLang('en');
  const fixture = TestBed.createComponent(component);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const press = async (label: string) => {
    const b = Array.from(el.querySelectorAll('button')).find((x) => x.textContent?.trim() === label) as HTMLElement | undefined;
    if (!b) throw new Error(`no button ${label}: ${el.textContent}`);
    b.click();
    await fixture.whenStable();
    fixture.detectChanges();
  };
  return { el, submitted, press };
}

describe('declining a request', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('asks once more before declining, since a decline cannot be undone', async () => {
    const { el, submitted, press } = mount(ApprovalsPage, start());
    await press('Decline');
    expect(submitted).toEqual([]);
    expect(el.textContent).toContain('can’t be undone');
    await press('Cancel');
    expect(el.textContent).not.toContain('can’t be undone');
    await press('Decline');
    await press('Yes, decline');
    expect(submitted).toMatchObject([{ type: 'decide_request', payload: { approve: false } }]);
  });
});

describe('entries the server did not accept', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('say which entry it was and what to do', () => {
    let s = start();
    const r = applyCommand(s, { id: 'cmd-farmer-000001', type: 'add_farmer', at: new Date().toISOString(), payload: { name: 'Pedro Santos' } }, OWNER, null);
    s = applyChanges(s, (r as any).changes);
    const problem = {
      command: { id: 'p1', type: 'purchase', at: new Date().toISOString(), payload: { ticketNo: 'D2-000007', farmerId: 'cmd-farmer-000001', grossKg: 412, priceCentsPerKg: 45_00 } },
      error: 'removed',
    };
    const { el } = mount(ChecksPage, s, [problem]);
    const text = el.textContent ?? '';
    expect(text).toContain('D2-000007');
    expect(text).toContain('Pedro Santos');
    expect(text).toContain('412 kg');
    expect(text).toContain('This person was removed');
    expect(text).toContain('If it really happened, enter it again');
  });
});
