import { CASH_OUT_CATEGORIES, COMMAND_TYPES, MONEY_CATEGORIES, emptyState, runChecks } from '@copra/core';
import { DICT } from './dict';

const has = (k: string) => Object.prototype.hasOwnProperty.call(DICT, k);

describe('labels', () => {
  it('has every label in English, Filipino and Bisaya', () => {
    for (const [key, row] of Object.entries(DICT)) {
      if (key === 'dot.none') continue;
      expect(row.length, key).toBe(3);
      for (const s of row) expect(s.trim().length, key).toBeGreaterThan(0);
    }
  });

  it('uses the same {values} in every language', () => {
    for (const [key, row] of Object.entries(DICT)) {
      const names = row.map((s) => (s.match(/\{[a-z]+\}/g) ?? []).sort().join(','));
      expect(new Set(names).size, key).toBe(1);
    }
  });

  it('has a label for every money category, command, check and alert', () => {
    for (const c of [...MONEY_CATEGORIES, ...CASH_OUT_CATEGORIES]) expect(has(`cat.${c}`), c).toBe(true);
    for (const c of COMMAND_TYPES) expect(has(`cmd.${c}`), c).toBe(true);
    for (const c of runChecks(emptyState(), new Date().toISOString())) expect(has(`check.${c.id}`), c.id).toBe(true);
    for (const a of ['truckload_ready', 'request_pending', 'rate_to_accept', 'advance_overdue', 'cash_count_off', 'check_failed', 'price_not_set', 'delivery_to_settle', 'time_out_missing', 'stock_count_off', 'cash_not_counted', 'large_expense']) {
      expect(has(`alert.${a}`), a).toBe(true);
    }
  });
});
