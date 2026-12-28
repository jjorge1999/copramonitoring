import { TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { applyChanges, applyCommand, emptyState, type State } from '@copra/core';
import { BooksService } from '../core/books.service';
import { I18n } from '../core/i18n';
import { SessionService } from '../core/session.service';
import { BuyPage } from './buy.page';
import { HomePage } from './home.page';

const ME = { id: 'u-owner', name: 'Nanay', role: 'owner' as const, deviceCode: 'D1' };

function books(): State {
  let s = emptyState();
  s.app_user = [{ id: ME.id, name: 'Nanay', role: 'owner', disabledAt: null, createdAt: '2026-12-01T00:00:00Z' }];
  const run = (id: string, type: any, payload: any) => {
    const r = applyCommand(s, { id, type, at: '2026-12-01T01:00:00.000Z', payload }, { userId: ME.id, role: 'owner', deviceCode: 'D1' }, null);
    if (!r.ok) throw new Error(r.error);
    s = applyChanges(s, r.changes);
  };
  run('cmd-price-0001', 'set_buy_price', { centsPerKg: 4500 });
  run('cmd-farmer-001', 'add_farmer', { name: 'Pedro Santos' });
  run('cmd-capital-01', 'cash_in', { category: 'capital_in', amountCents: 5_000_000 });
  return s;
}

function setup<T>(component: new (...a: any[]) => T) {
  const state = signal(books());
  const submitted: { type: string; payload: Record<string, unknown> }[] = [];
  const fakeBooks = {
    state: computed(() => state()),
    outbox: signal([]),
    problems: signal([]),
    lastSync: signal(null),
    online: signal(true),
    submit: async (type: string, payload: Record<string, unknown>) => {
      submitted.push({ type, payload });
      return { ok: true, id: 'new-id' };
    },
  };
  const fakeSession = {
    me: signal(ME),
    isOwner: signal(true),
    nextTicket: async () => 'D1-000001',
  };
  TestBed.configureTestingModule({
    imports: [component as any],
    providers: [provideRouter([]), { provide: BooksService, useValue: fakeBooks }, { provide: SessionService, useValue: fakeSession }],
  });
  TestBed.inject(I18n).setLang('en');
  const fixture = TestBed.createComponent(component);
  return { fixture, submitted, el: fixture.nativeElement as HTMLElement };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

function tap(el: HTMLElement, selector: string, text: string) {
  const b = Array.from(el.querySelectorAll(selector)).find((x) => x.textContent?.includes(text)) as HTMLButtonElement | undefined;
  if (!b) throw new Error(`no ${selector} with ${text}`);
  b.click();
}

function type(el: HTMLElement, value: string) {
  const box = el.querySelector('input.num') as HTMLInputElement;
  box.value = value;
  box.dispatchEvent(new Event('input'));
}

describe('Buy screen', () => {
  it('asks four things and works out the rest on the read-back', async () => {
    const { fixture, el, submitted } = setup(BuyPage);
    await fixture.whenStable();
    tap(el, 'button.pick', 'Pedro Santos');
    await fixture.whenStable();
    // Pickup or delivered, each with this farmer's price.
    expect(el.textContent).toContain('₱45.00/kg');
    expect(el.textContent).toContain('no price yet');
    tap(el, 'button.pick', 'Delivered');
    await fixture.whenStable();
    type(el, '412');
    await fixture.whenStable();
    (el.querySelector('button.primary') as HTMLButtonElement).click();
    await fixture.whenStable();
    type(el, '12');
    await fixture.whenStable();
    (el.querySelector('button.primary') as HTMLButtonElement).click();
    await fixture.whenStable();

    const text = el.querySelector('.readback')!.textContent!;
    expect(text).toContain('Pedro Santos sold 412 kg. Pay ₱17,056.80 in cash.');
    expect(text).toContain('379 kg');
    expect(text).toContain('usual price');
    expect(text).toContain('Entered by');

    (el.querySelector('button.yes') as HTMLButtonElement).click();
    await tick();
    await fixture.whenStable();
    expect(submitted).toEqual([
      {
        type: 'purchase',
        payload: { ticketNo: 'D1-000001', farmerId: 'cmd-farmer-001', mode: 'delivered', grossKg: 412, moisturePct: 12, priceCentsPerKg: 4500, advanceDeductCents: 0 },
      },
    ]);
    expect(el.textContent).toContain('Ticket D1-000001');
  });

  it('asks a farmer’s pickup price once and remembers it', async () => {
    const { fixture, el, submitted } = setup(BuyPage);
    await fixture.whenStable();
    tap(el, 'button.pick', 'Pedro Santos');
    await fixture.whenStable();
    tap(el, 'button.pick', 'Pickup');
    await fixture.whenStable();
    type(el, '100');
    await fixture.whenStable();
    (el.querySelector('button.primary') as HTMLButtonElement).click();
    await fixture.whenStable();
    type(el, '6');
    await fixture.whenStable();
    (el.querySelector('button.primary') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(el.textContent).toContain('Price per kilo for Pedro Santos, pickup');
    type(el, '43.50');
    await fixture.whenStable();
    (el.querySelector('button.primary') as HTMLButtonElement).click();
    await fixture.whenStable();
    expect(el.querySelector('.readback')!.textContent).toContain('Pay ₱4,350.00');
    (el.querySelector('button.yes') as HTMLButtonElement).click();
    await tick();
    await fixture.whenStable();
    expect(submitted[0]!.payload).toMatchObject({ mode: 'pickup', priceCentsPerKg: 4350, setFarmerPrice: true });
  });

  it('stops at 14% moisture', async () => {
    const { fixture, el } = setup(BuyPage);
    await fixture.whenStable();
    tap(el, 'button.pick', 'Pedro Santos');
    await fixture.whenStable();
    tap(el, 'button.pick', 'Delivered');
    await fixture.whenStable();
    type(el, '100');
    await fixture.whenStable();
    (el.querySelector('button.primary') as HTMLButtonElement).click();
    await fixture.whenStable();
    type(el, '14');
    await fixture.whenStable();
    expect(el.textContent).toContain('must be rejected');
    expect((el.querySelector('button.primary') as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('Home screen', () => {
  it('shows the owners four big numbers and four buttons', async () => {
    const { fixture, el } = setup(HomePage);
    await fixture.whenStable();
    const tiles = Array.from(el.querySelectorAll('.tile')).map((t) => Array.from(t.querySelectorAll('span')).map((s) => s.textContent?.trim()).join(' '));
    expect(tiles).toEqual(['₱50,000.00 Cash on hand', '0 kg Copra on hand', '₱0.00 Advances owed', '₱0.00 Profit this month']);
    expect(Array.from(el.querySelectorAll('.action')).map((a) => a.textContent?.trim())).toEqual(['Buy', 'Sell to buyer', 'Cash out', 'Advance']);
    expect(el.textContent).toContain('The numbers add up');
  });

  it("shows the owners this month's money in, money out and profit, and that unsold copra isn't counted yet", async () => {
    const { fixture, el } = setup(HomePage);
    await fixture.whenStable();
    const month = el.querySelector('.month')!;
    // Folded at first: only the profit line, with the arrow to open it.
    expect(Array.from(month.querySelectorAll('.line')).map((l) => l.textContent!.replace(/\s+/g, ' ').trim())).toEqual(['Profit₱0.00']);
    (month.querySelector('button.fold') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(localStorage.getItem('copra.month_open')).toBe('1');
    const lines = Array.from(month.querySelectorAll('.line')).map((l) => `${l.querySelector('dt')!.textContent!.trim()} ${l.querySelector('dd')!.textContent!.trim()}`);
    expect(lines).toEqual([
      'Money in: buyers paid +₱0.00',
      'Money out: what that copra cost −₱0.00',
      'Money out: trucking, loaders and other costs −₱0.00',
      'Profit ₱0.00',
    ]);
    expect(month.textContent).toContain('is not counted yet. It earns when a buyer pays for the truck.');
    localStorage.removeItem('copra.month_open');
  });
});
