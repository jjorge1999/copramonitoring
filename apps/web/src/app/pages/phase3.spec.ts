import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { applyChanges, applyCommand, emptyState, type Actor, type CommandType, type State } from '@copra/core';
import { BooksService } from '../core/books.service';
import { I18n } from '../core/i18n';
import { SessionService } from '../core/session.service';
import { BodegaPage } from './bodega.page';
import { DeliveryPage } from './delivery.page';
import { FarmerPage } from './farmers.page';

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
    const id = `cmd-p3-${String(seq).padStart(6, '0')}`;
    const r = applyCommand(s, { id, type, at, payload }, actor, null);
    if (!r.ok) throw new Error(`${type}: ${r.error} ${r.detail ?? ''}`);
    s = applyChanges(s, r.changes);
    return id;
  };
  run(OWNER, 'cash_in', { category: 'capital_in', amountCents: 200_000_00 }, ago(5));
  const pedro = run(OWNER, 'add_farmer', { name: 'Pedro Santos' }, ago(5));
  const mill = run(OWNER, 'add_buyer', { name: 'Mill A' }, ago(5));
  run(OWNER, 'purchase', { ticketNo: 'D1-000001', farmerId: pedro, grossKg: 1000, moisturePct: 12, priceCentsPerKg: 45_00 }, ago(4));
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
      const id = `cmd-ui3-${String(seq).padStart(6, '0')}`;
      const r = applyCommand(state(), { id, type, at: new Date().toISOString(), payload }, actor, null);
      if (!r.ok) return { ok: false, error: r.error };
      state.set(applyChanges(state(), r.changes));
      submitted.push({ type, payload });
      return { ok: true, id };
    },
  };
  const fakeSession = { me: signal({ id: actor.userId, name: 'x', role: actor.role, deviceCode: actor.deviceCode }), isOwner: signal(actor.role === 'owner'), isSite: signal(false) };
  TestBed.configureTestingModule({
    imports: [component as any],
    providers: [provideRouter([]), { provide: BooksService, useValue: fakeBooks }, { provide: SessionService, useValue: fakeSession }],
  });
  TestBed.inject(I18n).setLang('en');
  const fixture = TestBed.createComponent(component);
  return { fixture, submitted, state, el: fixture.nativeElement as HTMLElement };
}

function tap(el: HTMLElement, selector: string, text: string) {
  const b = Array.from(el.querySelectorAll(selector)).find((x) => x.textContent?.includes(text)) as HTMLElement | undefined;
  if (!b) throw new Error(`no ${selector} with "${text}" in: ${el.textContent}`);
  b.click();
}

function type(el: HTMLElement, value: string) {
  const box = el.querySelector('input.num') as HTMLInputElement;
  box.value = value;
  box.dispatchEvent(new Event('input'));
}

async function settle(fixture: { whenStable(): Promise<unknown>; detectChanges(): void }) {
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
}

describe('Bodega screen', () => {
  it('starts and finishes a drying batch, and shows what drying does not explain', async () => {
    const b = books();
    const { fixture, el, submitted } = mount(BodegaPage, b.get(), MANAGER);
    await settle(fixture);
    expect(el.textContent).toContain('Copra on hand: 1,000 kg at 12.0% average moisture');
    tap(el, 'button', 'Start drying');
    await settle(fixture);
    type(el, '1000');
    await settle(fixture);
    tap(el, 'button', 'Next');
    await settle(fixture);
    // Moisture is filled in from the bodega average.
    expect((el.querySelector('input.num') as HTMLInputElement).value).toBe('12');
    tap(el, 'button', 'Next');
    await settle(fixture);
    expect(el.textContent).toContain('1,000 kg at 12.0% goes into the dryer.');
    tap(el, 'button.yes', 'Yes');
    await settle(fixture);
    tap(el, 'button', 'Done drying');
    await settle(fixture);
    type(el, '930');
    await settle(fixture);
    tap(el, 'button', 'Next');
    await settle(fixture);
    tap(el, 'button', 'Next'); // 6% is filled in
    await settle(fixture);
    expect(el.textContent).toContain('1,000 kg went in, 930 kg came out.');
    expect(el.textContent).toContain('936.2 kg'); // what drying explains
    expect(el.textContent).toContain('+6.2 kg'); // not explained
    tap(el, 'button.yes', 'Yes');
    await settle(fixture);
    expect(submitted.map((s) => s.type)).toEqual(['drying_start', 'drying_done']);
    expect(el.textContent).toContain('Copra on hand: 930 kg at 6.0% average moisture');
  });

  it('records a count, and only an owner can use it', async () => {
    const b = books();
    b.run(MANAGER, 'stock_count', { countedKg: 990 }, ago(1));
    const { fixture, el, submitted } = mount(BodegaPage, b.get(), OWNER);
    await settle(fixture);
    expect(el.textContent).toContain('Counted 990 kg, records 1,000 kg, difference −10 kg');
    tap(el, 'button', 'Use this count');
    await settle(fixture);
    expect(submitted[0]!.type).toBe('stock_count_accept');
    expect(el.textContent).toContain('Copra on hand: 990 kg');
    expect(el.textContent).toContain('Used by Nanay');
  });
});

describe('Delivery report', () => {
  it('shows weights, moisture and the margin for one truck', async () => {
    const b = books();
    const d = b.run(OWNER, 'delivery_load', { ticketNo: 'D1-000002', buyerId: b.mill, loadedKg: 1000, haulingCents: 1_000_00 }, ago(2));
    b.run(OWNER, 'delivery_settle', { deliveryId: d, buyerGrossKg: 990, buyerMoisturePct: 7, priceCentsPerKg: 52_00, receivedCents: 50_000_00 }, ago(1));
    const { fixture, el } = mount(DeliveryPage, b.get(), OWNER);
    fixture.componentRef.setInput('id', d);
    await settle(fixture);
    expect(el.textContent).toContain('Delivery D1-000002');
    expect(el.textContent).toContain('Mill A');
    expect(el.textContent).toContain('990 kg');
    // ₱50,000 − ₱41,400 copra − ₱1,000 trucking − ₱0 loaders.
    expect(el.textContent).toContain('₱7,600.00');
  });
});

describe('Farmer statement', () => {
  it('shows what the farmer sold and what they still owe', async () => {
    const b = books();
    const adv = b.run(OWNER, 'advance_create', { partyType: 'farmer', partyId: b.pedro, amountCents: 2_000_00, dueDate: '2099-01-01', repayment: 'cash' }, ago(3));
    b.run(OWNER, 'advance_sign', { advanceId: adv, termsText: 'Borrows ₱2,000.00', borrowerSignature: SIG, ownerSignature: SIG }, ago(3));
    const { fixture, el } = mount(FarmerPage, b.get(), OWNER);
    fixture.componentRef.setInput('id', b.pedro);
    await settle(fixture);
    tap(el, 'button.chip', 'All');
    await settle(fixture);
    expect(el.textContent).toContain('Statement for Pedro Santos');
    expect(el.textContent).toContain('1,000 kg');
    expect(el.textContent).toContain('₱41,400.00');
    expect(el.textContent).toContain('₱2,000.00');
  });
});
