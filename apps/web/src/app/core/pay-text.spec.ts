import { TestBed } from '@angular/core/testing';
import { I18n } from './i18n';
import { acceptKey, acceptRate, rateText } from './pay-text';

describe('how a pay rate reads', () => {
  let i18n: I18n;
  beforeEach(() => {
    i18n = TestBed.inject(I18n);
    i18n.setLang('en');
  });

  it('says each scheme in plain words', () => {
    expect(rateText(i18n, { payType: 'daily', rateCents: 500_00 })).toBe('₱500.00 a day');
    expect(rateText(i18n, { payType: 'half_day', rateCents: 600_00 })).toBe('₱600.00 a day, half for 5 hours or less');
    expect(rateText(i18n, { payType: 'per_truck', rateCents: 150_00 })).toBe('₱150.00 a truck');
    expect(rateText(i18n, { payType: 'per_kg_loaded', rateCents: 10 })).toBe('₱0.10 a kilo loaded');
    expect(rateText(i18n, { payType: 'per_kg', rateCents: 20 })).toBe('₱0.20/kg');
  });

  it('gives the loader words to accept for each scheme', () => {
    expect(i18n.t(acceptKey('per_truck'), { name: 'Ben', rate: acceptRate({ payType: 'per_truck', rateCents: 150_00 }) })).toBe(
      'I, Ben, accept to be paid ₱150.00 for each truck I load or unload.',
    );
    expect(acceptKey('daily')).toBe('workers.accept_day');
    expect(acceptKey('per_kg')).toBe('workers.accept_kg');
  });
});
