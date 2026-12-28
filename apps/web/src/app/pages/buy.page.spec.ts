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

describe('Buy screen', () => {
  it('asks three things and works out the rest on the read-back', async () => {
    const { fixture, el, submitted } = setup(BuyPage);
    await fixture.whenStable();
    expect(el.textContent).toContain('Price today: ₱45.00/kg');

    (Array.from(el.querySelectorAll('button.pick')).find((b) => b.textContent?.includes('Pedro Santos')) as HTMLButtonElement).click();
    await fixture.whenStable();
    let box = el.querySelector('input.num') as HTMLInputElement;
    box.value = '412';
    box.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    (el.querySelector('button.primary') as HTMLButtonElement).click();
    await fixture.whenStable();

    box = el.querySelector('input.num') as HTMLInputElement;
    box.value = '12';
    box.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    (el.querySelector('button.primary') as HTMLButtonElement).click();
    await fixture.whenStable();

    const text = el.querySelector('.readback')!.textContent!;
    expect(text).toContain('Pedro Santos sold 412 kg. Pay ₱17,056.80 in cash.');
    expect(text).toContain('379 kg');
    expect(text).toContain('Entered by');

    (el.querySelector('button.yes') as HTMLButtonElement).click();
    await tick();
    await fixture.whenStable();
    expect(submitted).toEqual([
      { type: 'purchase', payload: { ticketNo: 'D1-000001', farmerId: 'cmd-farmer-001', grossKg: 412, moisturePct: 12, priceCentsPerKg: 4500, advanceDeductCents: 0 } },
    ]);
    expect(el.textContent).toContain('Ticket D1-000001');
  });

  it('stops at 14% moisture', async () => {
    const { fixture, el } = setup(BuyPage);
    await fixture.whenStable();
    (el.querySelector('button.pick') as HTMLButtonElement).click();
    await fixture.whenStable();
    let box = el.querySelector('input.num') as HTMLInputElement;
    box.value = '100';
    box.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    (el.querySelector('button.primary') as HTMLButtonElement).click();
    await fixture.whenStable();
    box = el.querySelector('input.num') as HTMLInputElement;
    box.value = '14';
    box.dispatchEvent(new Event('input'));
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
    expect(Array.from(el.querySelectorAll('.action')).map((a) => a.textContent?.trim())).toEqual(['Buy', 'Deliver', 'Cash out', 'Advance']);
    expect(el.textContent).toContain('The numbers add up');
  });
});
