import { manilaDay, parseNumber } from './format';

describe('parseNumber', () => {
  it('reads numbers the way people type them', () => {
    expect(parseNumber('412')).toBe(412);
    expect(parseNumber('412.5')).toBe(412.5);
    expect(parseNumber('412,5')).toBe(412.5);
    expect(parseNumber('1,250.50')).toBe(1250.5);
    expect(parseNumber('₱ 18,540')).toBe(18540);
  });

  it('refuses what is not a number', () => {
    expect(parseNumber('')).toBeNull();
    expect(parseNumber('12a')).toBeNull();
    expect(parseNumber('-5')).toBeNull();
    expect(parseNumber('1.2.3')).toBeNull();
  });

  it('gives Manila dates', () => {
    expect(manilaDay()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
