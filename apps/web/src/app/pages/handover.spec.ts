import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { applyChanges, applyCommand, emptyState, type State } from '@copra/core';
import { BooksService } from '../core/books.service';
import { I18n } from '../core/i18n';
import { SessionService } from '../core/session.service';
import { ApprovalsPage } from './approvals.page';
import { HomePage } from './home.page';
import { SignPage } from './sign.page';

const OWNER = { userId: 'u-owner', role: 'owner' as const, deviceCode: 'D1' };
const MANAGER = { userId: 'u-mgr', role: 'manager' as const, deviceCode: 'D2' };
const SIG = 'data:image/png;base64,' + 'A'.repeat(200);
const tick = () => new Promise((r) => setTimeout(r, 0));

function books(approved: { interestType?: string; interestRateBp?: number } | null) {
  let s = emptyState();
  s.app_user = [
    { id: OWNER.userId, name: 'Nanay', role: 'owner', disabledAt: null, createdAt: '2026-12-01T00:00:00Z' },
    { id: MANAGER.userId, name: 'Kuya Ben', role: 'manager', disabledAt: null, createdAt: '2026-12-01T00:00:00Z' },
  ];
  let n = 0;
  const run = (actor: any, type: any, payload: any) => {
    const r = applyCommand(s, { id: `cmd-h-${String(++n).padStart(6, '0')}`, type, at: new Date().toISOString(), payload }, actor, null);
    if (!r.ok) throw new Error(`${type}: ${r.error} ${r.detail ?? ''}`);
    s = applyChanges(s, r.changes);
    return `cmd-h-${String(n).padStart(6, '0')}`;
  };
  run(OWNER, 'cash_in', { category: 'capital_in', amountCents: 50_000_00 });
  run(OWNER, 'cash_out', { category: 'give_cash', amountCents: 10_000_00, toHolder: MANAGER.userId });
  const pedro = run(OWNER, 'add_farmer', { name: 'Pedro Santos' });
  const due = new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 10);
  const adv = run(MANAGER, 'advance_create', { partyType: 'farmer', partyId: pedro, amountCents: 2_000_00, dueDate: due, repayment: 'sales' });
  if (approved) run(OWNER, 'decide_request', { requestId: s.request[0]!.id, approve: true, ...approved });
  return { state: s, adv };
}

function mount<T>(component: new (...a: any[]) => T, start: State, actor: typeof OWNER | typeof MANAGER) {
  const state = signal(start);
  const submitted: { type: string; payload: any }[] = [];
  const fakeBooks = {
    state: computed(() => state()),
    outbox: signal([]),
    problems: signal([]),
    lastSync: signal(null),
    online: signal(true),
    submit: async (type: string, payload: any) => {
      submitted.push({ type, payload });
      const r = applyCommand(state(), { id: `cmd-x-${String(submitted.length).padStart(6, '0')}`, type: type as any, at: new Date().toISOString(), payload }, actor, null);
      if (r.ok) state.set(applyChanges(state(), r.changes));
      return r.ok ? { ok: true, id: 'x' } : { ok: false, error: r.error };
    },
  };
  const name = actor.role === 'owner' ? 'Nanay' : 'Kuya Ben';
  const fakeSession = { me: signal({ id: actor.userId, name, role: actor.role, deviceCode: actor.deviceCode }), isOwner: signal(actor.role === 'owner'), isSite: signal(false) };
  TestBed.configureTestingModule({
    imports: [component as any],
    providers: [provideRouter([]), { provide: BooksService, useValue: fakeBooks }, { provide: SessionService, useValue: fakeSession }],
  });
  TestBed.inject(I18n).setLang('en');
  const fixture = TestBed.createComponent(component);
  const el = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      await tick();
      fixture.detectChanges();
    }
  };
  const tap = async (text: string) => {
    const b = Array.from(el.querySelectorAll('button')).find((x) => x.textContent?.trim() === text) as HTMLButtonElement;
    if (!b) throw new Error(`no button ${text}`);
    b.click();
    await settle();
  };
  return { fixture, el, submitted, state, settle, tap };
}

describe('the manager hands over an approved advance', () => {
  it('owner approves with interest, from the Approvals screen', async () => {
    const b = books(null);
    const m = mount(ApprovalsPage, b.state, OWNER);
    await m.settle();
    await m.tap('Approve');
    expect(m.el.textContent).toContain('Interest on this advance?');
    expect(m.submitted).toHaveLength(0);
    await m.tap('Interest per month');
    const box = m.el.querySelector('input.num') as HTMLInputElement;
    box.value = '2';
    box.dispatchEvent(new Event('input'));
    await m.settle();
    await m.tap('Approve');
    expect(m.submitted[0]).toMatchObject({ type: 'decide_request', payload: { approve: true, interestType: 'month', interestRateBp: 200 } });
    expect(m.state().advance[0]).toMatchObject({ status: 'approved', interestType: 'month', interestRateBp: 200 });
  });

  it("shows the manager a link on the home screen", async () => {
    const b = books({});
    const m = mount(HomePage, b.state, MANAGER);
    await m.settle();
    expect(m.el.textContent).toContain('Get Pedro Santos’s signature and give ₱2,000.00');
  });

  it('takes only the farmer’s signature, on the owner’s terms, and records it', async () => {
    const b = books({ interestType: 'month', interestRateBp: 100 });
    const m = mount(SignPage, b.state, MANAGER);
    m.fixture.componentRef.setInput('id', b.adv);
    await m.settle();
    const terms = m.el.querySelector('.terms')!.textContent!;
    expect(terms).toContain('from Nanay');
    expect(terms).toContain('Handed over by Kuya Ben');
    expect(terms).toContain('1% per month');
    expect(m.el.querySelectorAll('canvas.sig')).toHaveLength(1);
    (m.fixture.componentInstance as SignPage).borrowerSig.set(SIG);
    await m.settle();
    await m.tap('Signed. Give ₱2,000.00');
    expect(m.submitted[0]!.payload.ownerSignature).toBeUndefined();
    expect(m.state().advance[0]).toMatchObject({ status: 'active', givenBy: MANAGER.userId, ownerSignature: null, interestType: 'month' });
  });
});
