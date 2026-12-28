import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { applyChanges, applyCommand, emptyState, type Actor, type CommandType, type State } from '@copra/core';
import { BooksService } from '../core/books.service';
import { I18n } from '../core/i18n';
import { SessionService } from '../core/session.service';
import { ReceiptPage } from './receipt.page';
import { SummaryPage } from './summary.page';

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
    const id = `cmd-p5-${String(seq).padStart(6, '0')}`;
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
      const id = `cmd-ui5-${String(seq).padStart(6, '0')}`;
      const r = applyCommand(state(), { id, type, at: new Date().toISOString(), payload }, actor, null);
      if (!r.ok) return { ok: false, error: r.error };
      state.set(applyChanges(state(), r.changes));
      submitted.push({ type, payload });
      return { ok: true, id };
    },
  };
  const fakeSession = { me: signal({ id: actor.userId, name: 'x', role: actor.role, deviceCode: actor.deviceCode }), isOwner: signal(actor.role === 'owner'), isSite: signal(false), fingerprintSupported: () => false, hasFingerprint: () => false };
  TestBed.configureTestingModule({
    imports: [component as any],
    providers: [provideRouter([]), { provide: BooksService, useValue: fakeBooks }, { provide: SessionService, useValue: fakeSession }],
  });
  TestBed.inject(I18n).setLang('en');
  const fixture = TestBed.createComponent(component);
  return { fixture, submitted, state, el: fixture.nativeElement as HTMLElement };
}


describe('phase 5: share and Bluetooth printer', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    delete (navigator as any).share;
    delete (navigator as any).bluetooth;
  });

  it('sends the week as plain text through the phone\'s share screen', async () => {
    const sent: string[] = [];
    (navigator as any).share = async (d: { text: string }) => {
      sent.push(d.text);
    };
    const b = books();
    const { fixture, el } = mount(SummaryPage, b.get(), OWNER);
    fixture.detectChanges();
    (Array.from(el.querySelectorAll('button')).find((x) => x.textContent?.includes('Send to the family chat')) as HTMLElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('Copra bought (weighed): 1,000 kg');
    expect(sent[0]).toMatch(/! .+ ₱7,500\.00 \(Mang Ramon\)/);
    expect(el.textContent).toContain('Sent to the share screen.');
  });

  it('prints the ticket on a Bluetooth printer when the phone has Bluetooth', async () => {
    const written: number[] = [];
    (navigator as any).bluetooth = {
      requestDevice: async () => ({
        gatt: {
          connect: async () => ({
            disconnect: () => undefined,
            getPrimaryServices: async () => [
              {
                getCharacteristics: async () => [
                  { properties: { write: false, writeWithoutResponse: false }, writeValue: async () => undefined },
                  { properties: { write: true, writeWithoutResponse: false }, writeValue: async (d: Uint8Array) => void written.push(...d) },
                ],
              },
            ],
          }),
        },
      }),
    };
    const b = books();
    const ticket = b.get().purchase[0]!;
    const { fixture, el } = mount(ReceiptPage, b.get(), OWNER);
    fixture.componentRef.setInput('kind', 'purchase');
    fixture.componentRef.setInput('id', ticket.id);
    fixture.detectChanges();
    (Array.from(el.querySelectorAll('button')).find((x) => x.textContent?.includes('Bluetooth')) as HTMLElement).click();
    await new Promise((r) => setTimeout(r, 20));
    const text = String.fromCharCode(...written.filter((x) => x >= 0x20 && x < 0x7f));
    expect(text).toContain('D2-000001');
    expect(text).toContain('P41,400.00');
    expect(written.slice(0, 2)).toEqual([0x1b, 0x40]);
  });

  it('hides the Bluetooth button where the phone cannot do it', () => {
    const b = books();
    const { fixture, el } = mount(ReceiptPage, b.get(), OWNER);
    fixture.componentRef.setInput('kind', 'purchase');
    fixture.componentRef.setInput('id', b.get().purchase[0]!.id);
    fixture.detectChanges();
    expect(el.textContent).not.toContain('Bluetooth');
  });
});
