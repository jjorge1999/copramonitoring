import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FitText } from './fit';

@Component({
  imports: [FitText],
  template: `<div class="tiles" data-fit-group>
    @for (v of values(); track $index) {
      <a class="tile"><span class="tile-value" [appFit]="v">{{ v }}</span></a>
    }
  </div>`,
})
class Host {
  readonly values = signal(['₱0.00', '₱130,000.00', '₱12,345,678.90', '12.53 t']);
}

/**
 * jsdom has no layout, so the widths a phone would give are set by hand:
 * each number's width at the normal 35px, and each card's room when there
 * are two cards a row or one (stacked).
 */
function fakeLayout(group: HTMLElement, els: HTMLElement[], textAt35: number[], room: { half: number; full: number }) {
  els.forEach((el, i) => {
    Object.defineProperty(el, 'clientWidth', { configurable: true, get: () => (group.classList.contains('fit-stack') ? room.full : room.half) });
    Object.defineProperty(el, 'scrollWidth', { configurable: true, get: () => textAt35[i]! });
  });
  const real = window.getComputedStyle;
  vi.spyOn(window, 'getComputedStyle').mockImplementation((e: Element) => (els.includes(e as HTMLElement) ? ({ fontSize: '35px' } as CSSStyleDeclaration) : real(e)));
}

describe('numbers on the dashboard cards', () => {
  afterEach(() => vi.restoreAllMocks());

  function setup() {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const group = fixture.nativeElement.querySelector('.tiles') as HTMLElement;
    const els = Array.from(group.querySelectorAll('.tile-value')) as HTMLElement[];
    const dir = fixture.debugElement.query((d) => d.nativeElement === els[0]).injector.get(FitText);
    return { fixture, group, els, dir };
  }
  const sizes = (els: HTMLElement[]) => new Set(els.map((e) => e.style.fontSize));

  it('keeps the normal size when every number fits', () => {
    const { group, els, dir } = setup();
    fakeLayout(group, els, [80, 120, 130, 90], { half: 139, full: 324 });
    dir.fit();
    expect(sizes(els)).toEqual(new Set(['']));
    expect(group.classList.contains('fit-stack')).toBe(false);
  });

  it('gives every card the same number size, the one the longest number needs', () => {
    const { group, els, dir } = setup();
    // ₱130,000.00 is the longest here: 200px at 35px in a 139px card → about 24px for all.
    fakeLayout(group, els, [80, 200, 150, 90], { half: 139, full: 324 });
    dir.fit();
    expect(sizes(els).size).toBe(1);
    const px = parseFloat(els[0]!.style.fontSize);
    expect(px).toBeGreaterThanOrEqual(20);
    expect(px * (200 / 35)).toBeLessThanOrEqual(139);
    expect(group.classList.contains('fit-stack')).toBe(false);
  });

  it('puts every card on its own row, still all alike, when millions would get too small (390px and 320px)', () => {
    const { group, els, dir } = setup();
    // ₱12,345,678.90 is about 280px at 35px: too small for half a 390px phone, fits a whole row.
    fakeLayout(group, els, [80, 213, 280, 120], { half: 139, full: 324 });
    dir.fit();
    expect(group.classList.contains('fit-stack')).toBe(true);
    expect(sizes(els)).toEqual(new Set(['']));
    vi.restoreAllMocks();
    // 320px: a whole row is about 254px, so all numbers shrink alike to fit it.
    fakeLayout(group, els, [80, 213, 280, 120], { half: 104, full: 254 });
    dir.fit();
    expect(group.classList.contains('fit-stack')).toBe(true);
    expect(sizes(els).size).toBe(1);
    expect(parseFloat(els[2]!.style.fontSize) * (280 / 35)).toBeLessThanOrEqual(254);
  });

  it('goes back to two a row when the numbers get small again', () => {
    const { group, els, dir } = setup();
    fakeLayout(group, els, [80, 213, 280, 120], { half: 139, full: 324 });
    dir.fit();
    expect(group.classList.contains('fit-stack')).toBe(true);
    vi.restoreAllMocks();
    fakeLayout(group, els, [80, 100, 110, 90], { half: 139, full: 324 });
    dir.fit();
    expect(group.classList.contains('fit-stack')).toBe(false);
  });
});
