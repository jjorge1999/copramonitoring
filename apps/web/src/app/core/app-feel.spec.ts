import { installAppFeel } from './app-feel';

function tap(target: Element, t: number) {
  const e = new Event('touchend', { bubbles: true, cancelable: true }) as TouchEvent;
  Object.defineProperty(e, 'touches', { value: [] });
  Object.defineProperty(e, 'changedTouches', { value: [{}] });
  Object.defineProperty(e, 'timeStamp', { value: t });
  target.dispatchEvent(e);
  return e.defaultPrevented;
}

describe('the app feels like an installed app', () => {
  let undo: () => void;
  afterEach(() => {
    undo?.();
    document.body.innerHTML = '';
  });

  it('stops a quick second tap on empty space from zooming', () => {
    document.body.innerHTML = '<main><p id="space">text</p></main>';
    undo = installAppFeel();
    const space = document.getElementById('space')!;
    expect(tap(space, 1000)).toBe(false);
    expect(tap(space, 1200)).toBe(true);
    // A slow second tap is just a tap.
    expect(tap(space, 2000)).toBe(false);
  });

  it('never blocks a quick second tap on a button, so a fast PIN still counts', () => {
    document.body.innerHTML = '<button id="b"><span id="digit">1</span></button>';
    undo = installAppFeel();
    const digit = document.getElementById('digit')!;
    expect(tap(digit, 1000)).toBe(false);
    expect(tap(digit, 1100)).toBe(false);
  });

  it('stops a two-finger pinch but never a one-finger scroll', () => {
    document.body.innerHTML = '<main id="m"></main>';
    undo = installAppFeel();
    const m = document.getElementById('m')!;
    const move = (fingers: number) => {
      const e = new Event('touchmove', { bubbles: true, cancelable: true }) as TouchEvent;
      Object.defineProperty(e, 'touches', { value: Array.from({ length: fingers }, () => ({})) });
      m.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(move(1)).toBe(false);
    expect(move(2)).toBe(true);
    const g = new Event('gesturestart', { bubbles: true, cancelable: true });
    m.dispatchEvent(g);
    expect(g.defaultPrevented).toBe(true);
  });
});
