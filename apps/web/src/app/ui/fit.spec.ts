import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FitText } from './fit';

@Component({
  imports: [FitText],
  template: `<div class="tiles"><a class="tile" data-fit-wide><span class="tile-value" [appFit]="value()">{{ value() }}</span></a></div>`,
})
class Host {
  readonly value = signal('₱999,999,999.99');
}

/** jsdom has no layout, so the widths a phone would give are set by hand. */
function fakeLayout(el: HTMLElement, tile: HTMLElement, opts: { half: number; full: number; textAt35: number }) {
  Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => (tile.classList.contains('fit-wide') ? opts.full : opts.half) });
  Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => opts.textAt35 });
  el.style.fontSize = '';
  const real = window.getComputedStyle;
  vi.spyOn(window, 'getComputedStyle').mockImplementation((e: Element) => (e === el && !el.style.fontSize ? ({ fontSize: '35px' } as CSSStyleDeclaration) : real(e)));
}

describe('big numbers on the dashboard', () => {
  afterEach(() => vi.restoreAllMocks());

  function setup() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const el = fixture.nativeElement.querySelector('.tile-value') as HTMLElement;
    const tile = fixture.nativeElement.querySelector('.tile') as HTMLElement;
    const dir = fixture.debugElement.children[0]!.children[0]!.children[0]!.injector.get(FitText);
    return { fixture, el, tile, dir };
  }

  it('keeps a number that fits at its normal size, on half a row', () => {
    const { el, tile, dir } = setup();
    fakeLayout(el, tile, { half: 139, full: 324, textAt35: 120 });
    dir.fit();
    expect(el.style.fontSize).toBe('');
    expect(tile.classList.contains('fit-wide')).toBe(false);
  });

  it('shrinks a slightly long number to fit half a row', () => {
    const { el, tile, dir } = setup();
    fakeLayout(el, tile, { half: 139, full: 324, textAt35: 200 });
    dir.fit();
    // 35 × 139 / 200 = 24.3px, above the 22px floor.
    expect(parseFloat(el.style.fontSize)).toBeGreaterThanOrEqual(22);
    expect(parseFloat(el.style.fontSize)).toBeLessThanOrEqual(24.3);
    expect(tile.classList.contains('fit-wide')).toBe(false);
  });

  it('gives ₱999,999,999.99 the whole row at 390px and at 320px, every digit shown', () => {
    const { el, tile, dir } = setup();
    // 390px phone: half a card is about 139px, a whole row 324px; the number is about 292px wide at 35px.
    fakeLayout(el, tile, { half: 139, full: 324, textAt35: 292 });
    dir.fit();
    expect(tile.classList.contains('fit-wide')).toBe(true);
    expect(el.style.fontSize).toBe('');
    expect(el.textContent).toBe('₱999,999,999.99');
    // 320px phone: a whole row is about 254px, so it shrinks a little to fit.
    vi.restoreAllMocks();
    fakeLayout(el, tile, { half: 104, full: 254, textAt35: 292 });
    dir.fit();
    expect(tile.classList.contains('fit-wide')).toBe(true);
    const size = parseFloat(el.style.fontSize);
    expect(size * (292 / 35)).toBeLessThanOrEqual(254);
    expect(size).toBeGreaterThan(29);
  });

  it('goes back to half a row when the number gets small again', () => {
    const { el, tile, dir } = setup();
    fakeLayout(el, tile, { half: 139, full: 324, textAt35: 292 });
    dir.fit();
    expect(tile.classList.contains('fit-wide')).toBe(true);
    vi.restoreAllMocks();
    fakeLayout(el, tile, { half: 139, full: 324, textAt35: 100 });
    dir.fit();
    expect(tile.classList.contains('fit-wide')).toBe(false);
  });
});
