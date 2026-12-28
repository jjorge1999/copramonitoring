import { describe, expect, it } from 'vitest';
import { allDeliveryShares, deliveryReport, holderBalance, runChecks, shareholderBalances } from '../src/index';
import { Books, MANAGER, OWNER } from './helpers';

const DAY1 = '2026-12-01T01:00:00.000Z';
const t = (day: number, hour = 1) => `2026-12-${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}:00:00.000Z`;

function setup() {
  const b = new Books();
  b.run(OWNER, 'cash_in', { category: 'capital_in', amountCents: 500_000_00 }, DAY1);
  b.run(OWNER, 'set_buy_price', { centsPerKg: 45_00 }, DAY1);
  const pedro = b.run(OWNER, 'add_farmer', { name: 'Pedro Santos' }, DAY1);
  const mill = b.run(OWNER, 'add_buyer', { name: 'Mill A' }, DAY1);
  const tito = b.run(OWNER, 'add_shareholder', { name: 'Tito Ben' }, DAY1);
  const nanay = b.run(OWNER, 'add_shareholder', { name: 'Nanay' }, DAY1);
  const tatay = b.run(OWNER, 'add_shareholder', { name: 'Tatay' }, DAY1);
  return { b, pedro, mill, tito, nanay, tatay };
}

/** Buy 1,000 kg at ₱45 and sell it in one truck with ₱2,000 trucking. */
function truck(b: Books, pedro: string, mill: string, n: number, receivedCents: number, day: number) {
  b.run(OWNER, 'purchase', { ticketNo: `A1-00000${n}`, farmerId: pedro, grossKg: 1000, moisturePct: 6, priceCentsPerKg: 45_00 }, t(day));
  const d = b.run(OWNER, 'delivery_load', { ticketNo: `A1-00010${n}`, buyerId: mill, loadedKg: 1000, haulingCents: 2_000_00 }, t(day, 2));
  b.run(OWNER, 'delivery_settle', { deliveryId: d, buyerGrossKg: 1000, buyerMoisturePct: 6, priceCentsPerKg: 60_00, receivedCents }, t(day, 3));
  return d;
}

describe('shareholders', () => {
  it('takes fixed shares off first, splits the rest by percent, and keeps past trucks on their old plan', () => {
    const { b, pedro, mill, tito, nanay, tatay } = setup();
    // Only owners set shares, and percents must add up to 100%.
    expect(b.tryRun(MANAGER, 'add_shareholder', { name: 'X' }, t(2))).toMatchObject({ ok: false, error: 'not_allowed' });
    expect(
      b.tryRun(OWNER, 'set_shares', { lines: [{ shareholderId: nanay, kind: 'percent', percentBp: 6000 }, { shareholderId: tatay, kind: 'percent', percentBp: 3000 }] }, t(2)),
    ).toMatchObject({ ok: false, error: 'bad_input', detail: 'percent_total' });
    b.run(
      OWNER,
      'set_shares',
      {
        lines: [
          { shareholderId: tito, kind: 'fixed', fixedCents: 1_000_00 },
          { shareholderId: nanay, kind: 'percent', percentBp: 6000 },
          { shareholderId: tatay, kind: 'percent', percentBp: 4000 },
        ],
      },
      t(2),
    );

    const d1 = truck(b, pedro, mill, 1, 60_000_00, 3);
    expect(deliveryReport(b.state, d1)!.marginCents).toBe(13_000_00); // ₱60,000 − ₱45,000 copra − ₱2,000 trucking
    const s1 = allDeliveryShares(b.state).get(d1)!;
    expect(s1).toMatchObject({ profitCents: 13_000_00, fixedTotalCents: 1_000_00, shortfall: false, fixedPaid: true, remainderCents: 12_000_00 });
    expect(s1.lines.map((l) => [l.shareholderId, l.amountCents])).toEqual([
      [tito, 1_000_00],
      [nanay, 7_200_00],
      [tatay, 4_800_00],
    ]);

    // A new plan starts when saved: truck 1 keeps 60/40, truck 2 is 50/50.
    b.run(OWNER, 'set_shares', { lines: [{ shareholderId: tito, kind: 'fixed', fixedCents: 1_000_00 }, { shareholderId: nanay, kind: 'percent', percentBp: 5000 }, { shareholderId: tatay, kind: 'percent', percentBp: 5000 }] }, t(4));
    const d2 = truck(b, pedro, mill, 2, 57_000_00, 5); // profit ₱10,000
    const all = allDeliveryShares(b.state);
    expect(all.get(d1)!.lines[1]!.amountCents).toBe(7_200_00);
    expect(all.get(d2)!.lines.map((l) => l.amountCents)).toEqual([1_000_00, 4_500_00, 4_500_00]);

    const bal = shareholderBalances(b.state);
    expect(bal.find((x) => x.shareholderId === nanay)).toMatchObject({ earnedCents: 11_700_00, paidCents: 0, owedCents: 11_700_00 });
    expect(bal.find((x) => x.shareholderId === tito)!.current).toMatchObject({ kind: 'fixed', fixedCents: 1_000_00 });
    expect(runChecks(b.state, t(28)).filter((c) => !c.ok)).toEqual([]);
  });

  it('gives no percent share on a truck with no profit; fixed shares are paid unless an owner says no', () => {
    const { b, pedro, mill, tito, nanay } = setup();
    b.run(OWNER, 'set_shares', { lines: [{ shareholderId: tito, kind: 'fixed', fixedCents: 1_000_00 }, { shareholderId: nanay, kind: 'percent', percentBp: 10000 }] }, t(2));
    const d = truck(b, pedro, mill, 1, 46_000_00, 3); // ₱46,000 − ₱45,000 − ₱2,000 = −₱1,000
    let s = allDeliveryShares(b.state).get(d)!;
    expect(s).toMatchObject({ profitCents: -1_000_00, shortfall: true, fixedPaid: true, remainderCents: 0, totalCents: 1_000_00 });
    expect(s.lines.find((l) => l.shareholderId === nanay)!.amountCents).toBe(0);

    expect(b.tryRun(MANAGER, 'share_choice', { deliveryId: d, payFixed: false }, t(4))).toMatchObject({ ok: false, error: 'not_allowed' });
    b.run(OWNER, 'share_choice', { deliveryId: d, payFixed: false }, t(4));
    s = allDeliveryShares(b.state).get(d)!;
    expect(s).toMatchObject({ fixedPaid: false, totalCents: 0, choiceBy: OWNER.userId });
    b.run(OWNER, 'share_choice', { deliveryId: d, payFixed: true }, t(5));
    expect(allDeliveryShares(b.state).get(d)!.totalCents).toBe(1_000_00);
  });

  it('pays out no more than is owed, from the owner’s cash, and a deleted payout is owed again', () => {
    const { b, pedro, mill, tito, nanay } = setup();
    b.run(OWNER, 'set_shares', { lines: [{ shareholderId: tito, kind: 'fixed', fixedCents: 1_000_00 }, { shareholderId: nanay, kind: 'percent', percentBp: 10000 }] }, t(2));
    truck(b, pedro, mill, 1, 60_000_00, 3);
    const cash = holderBalance(b.state.money_entry, OWNER.userId);
    expect(b.tryRun(OWNER, 'share_payout', { shareholderId: tito, amountCents: 1_000_01 }, t(4))).toMatchObject({ ok: false, error: 'too_much' });
    expect(b.tryRun(MANAGER, 'share_payout', { shareholderId: tito, amountCents: 1_000_00 }, t(4))).toMatchObject({ ok: false, error: 'not_allowed' });
    const pay = b.run(OWNER, 'share_payout', { shareholderId: tito, amountCents: 1_000_00 }, t(4));
    expect(holderBalance(b.state.money_entry, OWNER.userId)).toBe(cash - 1_000_00);
    expect(shareholderBalances(b.state).find((x) => x.shareholderId === tito)).toMatchObject({ earnedCents: 1_000_00, paidCents: 1_000_00, owedCents: 0 });
    // A payout is not a business cost: the truck's profit stays the same.
    expect(allDeliveryShares(b.state).values().next().value!.profitCents).toBe(13_000_00);
    expect(runChecks(b.state, t(28)).filter((c) => !c.ok)).toEqual([]);

    b.run(OWNER, 'void', { target: 'money_entry', targetId: pay, reason: 'wrong person' }, t(5));
    expect(shareholderBalances(b.state).find((x) => x.shareholderId === tito)!.owedCents).toBe(1_000_00);
    expect(holderBalance(b.state.money_entry, OWNER.userId)).toBe(cash);
  });
});
