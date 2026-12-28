import { MAX_UNLOCKED_MS, stillUnlocked } from './session.service';

const H = 3600_000;
const now = Date.parse('2026-12-28T08:00:00Z');

describe('staying unlocked across app opens', () => {
  it('stays open by default until 12 hours without use', () => {
    expect(stillUnlocked({ at: now - 2 * H, seen: now - 11 * H }, now, 'day')).toBe(true);
    expect(stillUnlocked({ at: now - 2 * H, seen: now - 13 * H }, now, 'day')).toBe(false);
  });

  it('asks at least once a week however much the app is used', () => {
    expect(stillUnlocked({ at: now - MAX_UNLOCKED_MS + H, seen: now - 60_000 }, now, 'day')).toBe(true);
    expect(stillUnlocked({ at: now - MAX_UNLOCKED_MS - 1, seen: now - 60_000 }, now, 'day')).toBe(false);
  });

  it('keeps the old 3-minute lock and an ask-every-time choice', () => {
    expect(stillUnlocked({ at: now - H, seen: now - 2 * 60_000 }, now, 'short')).toBe(true);
    expect(stillUnlocked({ at: now - H, seen: now - 4 * 60_000 }, now, 'short')).toBe(false);
    expect(stillUnlocked({ at: now, seen: now }, now, 'open')).toBe(false);
  });

  it('asks again with nothing saved, or when the clock went back', () => {
    expect(stillUnlocked(null, now, 'day')).toBe(false);
    expect(stillUnlocked({ at: now + H, seen: now + H }, now, 'day')).toBe(false);
  });
});
