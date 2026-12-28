import { describe, expect, it } from 'vitest';
import { asciiFold, escposReceipt, layoutLine } from '../src/index';

describe('receipt printer bytes', () => {
  it('folds text to what a cheap printer can show', () => {
    expect(asciiFold('₱41,400.00 · Pedro’s copra → 920 kg, Señor −5%')).toBe("P41,400.00 - Pedro's copra -> 920 kg, Senor -5%");
  });

  it('puts the amount flush right and wraps long labels', () => {
    expect(layoutLine({ left: 'Cash paid', right: '₱41,400.00' })).toEqual(['Cash paid             P41,400.00']);
    expect(layoutLine({ left: 'Taken off for advances owed by the farmer', right: '-₱500.00' })).toEqual(['Taken off for advances owed by', 'the farmer              -P500.00']);
    expect(layoutLine({ left: 'Ticket A1-000001', center: true })).toEqual(['        Ticket A1-000001']);
    for (const l of layoutLine({ left: 'x '.repeat(40), right: '1' })) expect(l.length).toBeLessThanOrEqual(32);
  });

  it('starts with a reset, marks bold, and ends with a feed and a cut', () => {
    const b = escposReceipt([{ left: 'COPRA', bold: true, center: true }, { left: 'Net', right: '920 kg' }]);
    expect([...b.slice(0, 5)]).toEqual([0x1b, 0x40, 0x1b, 0x45, 1]);
    expect([...b.slice(-6)]).toEqual([0x0a, 0x0a, 0x0a, 0x1d, 0x56, 1]);
    const text = String.fromCharCode(...b.filter((x) => x >= 0x20 && x < 0x7f));
    expect(text).toContain('COPRA');
    expect(text).toContain('Net                       920 kg');
    expect([...b].every((x) => x < 0x80)).toBe(true);
  });
});
