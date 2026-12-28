import { describe, expect, it } from 'vitest';
import { amountFor, deductionGrams, formatKg, formatPesos, formatWeight, moistureDeduction, weightAfterMoistureChange } from '../src/index';

describe('moisture deduction (PCA AO 02-03)', () => {
  it('has no deduction at the 6% base', () => {
    expect(moistureDeduction(60)).toEqual({ bp: 0, reject: false, provisional: false, belowTable: false });
  });

  it('uses the table rows from the plan exactly', () => {
    expect(moistureDeduction(70).bp).toBe(100);
    expect(moistureDeduction(90).bp).toBe(310);
    expect(moistureDeduction(100).bp).toBe(470);
    expect(moistureDeduction(120).bp).toBe(800);
    expect(moistureDeduction(139).bp).toBe(1080);
    expect(moistureDeduction(50).bp).toBe(200);
    expect(moistureDeduction(120).provisional).toBe(false);
  });

  it('interpolates between rows and marks it provisional', () => {
    const m = moistureDeduction(95);
    expect(m.bp).toBe(390);
    expect(m.provisional).toBe(true);
  });

  it('rejects 14% and above', () => {
    expect(moistureDeduction(140).reject).toBe(true);
    expect(moistureDeduction(250).reject).toBe(true);
    expect(moistureDeduction(139).reject).toBe(false);
  });

  it('flags moisture below the table', () => {
    expect(moistureDeduction(40)).toMatchObject({ bp: 200, belowTable: true });
  });

  it('refuses nonsense', () => {
    expect(() => moistureDeduction(12.5)).toThrow();
    expect(() => moistureDeduction(-1)).toThrow();
  });

  it('works out the plan example: 1,000 kg at 12% dried to 6% is about 936 kg', () => {
    expect(weightAfterMoistureChange(1_000_000, 120, 60)).toBe(936_170);
  });

  it('rounds deductions and amounts to the gram and centavo', () => {
    expect(deductionGrams(412_000, 800)).toBe(32_960);
    expect(amountFor(379_040, 45_00)).toBe(1_705_680);
    expect(amountFor(1, 1)).toBe(0);
  });

  it('formats pesos and kilos plainly', () => {
    expect(formatPesos(1_854_000)).toBe('₱18,540.00');
    expect(formatPesos(-5)).toBe('-₱0.05');
    expect(formatKg(412_050)).toBe('412.1 kg');
    expect(formatKg(-0)).toBe('0 kg');
    expect(formatKg(-40)).toBe('0 kg');
    expect(formatWeight(-4_000)).toBe('-4 kg');
  });
});

describe('weights on dashboards and summaries', () => {
  it('shows kilos under a tonne and tonnes from 1,000 kg up', () => {
    expect(formatWeight(850_000)).toBe('850 kg');
    expect(formatWeight(999_900)).toBe('999.9 kg');
    expect(formatWeight(1_000_000)).toBe('1 t');
    expect(formatWeight(12_530_000)).toBe('12.53 t');
    expect(formatWeight(12_534_400)).toBe('12.53 t');
    expect(formatWeight(1_234_567_000)).toBe('1,234.57 t');
    expect(formatWeight(-2_500_000)).toBe('-2.5 t');
  });
});
