import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { applyChanges, applyCommand, emptyState, type Actor, type CommandType, type State } from '@copra/core';
import { BooksService } from '../core/books.service';
import { I18n } from '../core/i18n';
import { SessionService } from '../core/session.service';
import { SettingsPage } from './settings.page';
import { PcaPage, SummaryPage } from './summary.page';

const OWNER: Actor = { userId: 'u-owner', role: 'owner', deviceCode: 'D1' };
const MANAGER: Actor = { userId: 'u-mgr', role: 'manager', deviceCode: 'D2' };
const SIG = 'data:image/png;base64,' + 'A'.repeat(200);

let seq = 0;
const ago = (days: number, hour = 1) => {
  const d = new Date(Date.now() - days * 86400000);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
};

function books() {
  let s = emptyState();
  s.app_user = [
    { id: OWNER.userId, name: 'Nanay', role: 'owner', disabledAt: null, createdAt: '2026-12-01T00:00:00Z' },
    { id: MANAGER.userId, name: 'Mang Ramon', role: 'manager', disabledAt: null, createdAt: '2026-12-01T00:00:00Z' },
  ];
  const run = (actor: Actor, type: CommandType, payload: Record<string, unknown>, at: string) => {
    seq++;
    const id = `cmd-p4-${String(seq).padStart(6, '0')}`;
    const r = applyCommand(s, { id, type, at, payload }, actor, null);
    if (!r.ok) throw new Error(`${type}: ${r.error} ${r.detail ?? ''}`);
    s = applyChanges(s, r.changes);
    return id;
  };
  run(OWNER, 'cash_in', { category: 'capital_in', amountCents: 200_000_00 }, ago(30));
  const pedro = run(OWNER, 'add_farmer', { name: 'Pedro Santos' }, ago(30));
  const mill = run(OWNER, 'add_buyer', { name: 'Mill A' }, ago(30));
  run(OWNER, 'cash_out', { category: 'give_cash', amountCents: 20_000_00, toHolder: MANAGER.userId }, ago(30));
  // Bought just now, so it is always in this week and this month.
  run(MANAGER, 'purchase', { ticketNo: 'D2-000001', farmerId: pedro, grossKg: 1000, moisturePct: 12, priceCentsPerKg: 45_00 }, new Date(Date.now() - 60000).toISOString());
  run(MANAGER, 'cash_out', { category: 'other_expense', amountCents: 7_500_00, note: 'scale repair' }, new Date(Date.now() - 30000).toISOString());
  return { run, get: () => s, pedro, mill };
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
      const id = `cmd-ui4-${String(seq).padStart(6, '0')}`;
      const r = applyCommand(state(), { id, type, at: new Date().toISOString(), payload }, actor, null);
      if (!r.ok) return { ok: false, error: r.error };
      state.set(applyChanges(state(), r.changes));
      submitted.push({ type, payload });
      return { ok: true, id };
    },
  };
  const fakeSession = { me: signal({ id: actor.userId, name: 'x', role: actor.role, deviceCode: actor.deviceCode }), isOwner: signal(actor.role === 'owner'), isSite: signal(false), fingerprintSupported: () => false, hasFingerprint: () => false, lockAfter: signal('day'), setLockAfter: async () => {} };
  TestBed.configureTestingModule({
    imports: [component as any],
    providers: [provideRouter([]), { provide: BooksService, useValue: fakeBooks }, { provide: SessionService, useValue: fakeSession }],
  });
  TestBed.inject(I18n).setLang('en');
  const fixture = TestBed.createComponent(component);
  return { fixture, submitted, state, el: fixture.nativeElement as HTMLElement };
}


describe('weekly summary page', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows this week beside the week before, large costs and each person\'s cash', () => {
    const b = books();
    const { fixture, el } = mount(SummaryPage, b.get(), OWNER);
    fixture.detectChanges();
    const text = el.textContent ?? '';
    expect(text).toContain('Copra bought (weighed)');
    expect(text).toContain('1 t'); // 1,000 kg shows as tonnes on This week
    expect(text).toContain('₱41,400.00');
    expect(text).toContain('Costs of ₱5,000.00 or more');
    expect(text).toContain('scale repair');
    // The manager got ₱20,000, paid ₱41,400 for copra and ₱7,500 for the scale: the books say −₱28,900, and no count yet.
    expect(text).toContain('Mang Ramon');
    expect(text).toContain('Not counted yet');

    // The week before has none of it.
    const before = Array.from(el.querySelectorAll('button')).find((x) => x.textContent?.includes('Week before')) as HTMLElement;
    before.click();
    fixture.detectChanges();
    const row = Array.from(el.querySelectorAll('table.sum tr')).find((r) => r.textContent?.includes('Copra bought'))!;
    expect(row.querySelectorAll('td')[0]!.textContent).toBe('0 kg');
  });

  it('colours this week by meaning, with a mark beside the colour', () => {
    const b = books();
    const { fixture, el } = mount(SummaryPage, b.get(), OWNER);
    fixture.detectChanges();
    const cell = (label: string) => Array.from(el.querySelectorAll('table.sum tr')).find((r) => r.textContent?.includes(label))!.querySelectorAll('td')[0]!;
    // Paid to farmers is money out: red with ▼.
    expect(cell('Money out to farmers').className).toBe('tone-bad');
    expect(cell('Money out to farmers').querySelector('.cue')?.textContent).toBe('▼');
    // Copra bought is a plain count: no colour, no mark.
    expect(cell('Copra bought').className).toBe('');
    expect(cell('Copra bought').querySelector('.cue')).toBeNull();
  });

  it('gives the PCA month totals', () => {
    const b = books();
    const { fixture, el } = mount(PcaPage, b.get(), OWNER);
    fixture.detectChanges();
    (Array.from(el.querySelectorAll('button')).find((x) => x.textContent?.includes('This month')) as HTMLElement).click();
    fixture.detectChanges();
    const text = el.textContent ?? '';
    expect(text).toContain('PCA registration no.');
    expect(text).toContain('920 kg'); // after moisture
    expect(text).toContain('12.0%');
    expect(text).toContain('₱45.00/kg');
  });

  it('lets owners set the large cost amount', async () => {
    const b = books();
    const { fixture, el, submitted } = mount(SettingsPage, b.get(), OWNER);
    fixture.detectChanges();
    const label = Array.from(el.querySelectorAll('label.q')).find((x) => x.textContent?.includes('Tell me about any cost')) as HTMLElement;
    const box = label.querySelector('input') as HTMLInputElement;
    expect(box.value).toBe('5000');
    box.value = '10000';
    box.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(submitted).toEqual([{ type: 'set_setting', payload: { key: 'large_expense_cents', value: 10_000_00 } }]);
  });
});
