import { DestroyRef, Directive, ElementRef, afterRenderEffect, inject, input } from '@angular/core';

/**
 * Keeps a whole number in its box, with every digit shown: ₱12,345,678.90 is
 * never cut, wrapped, scrolled or shortened to "₱12.3M".
 *
 * Inside a group (an element marked `data-fit-group`, like the dashboard
 * cards), every number gets the same size: the largest size at which the
 * longest one fits, so the cards look even. If that size would be smaller
 * than `fitMin` pixels, the group gets the class `fit-stack` (one card a row)
 * and the size is worked out again for the wider cards.
 *
 * Alone (a table cell), the number just shrinks to fit its own box.
 *
 * Use: <span class="tile-value" [appFit]="value">{{ value }}</span>
 * The input is the text, so the fit runs again whenever the number changes.
 */
@Directive({ selector: '[appFit]', host: { 'data-fit': '' } })
export class FitText {
  readonly appFit = input<unknown>('');
  readonly fitMin = input(20);
  private el = inject(ElementRef).nativeElement as HTMLElement;

  constructor() {
    afterRenderEffect(() => {
      this.appFit();
      this.fitMin();
      this.fit();
    });
    if (typeof ResizeObserver !== 'undefined') {
      // Watch the space the group sits in: stacking the cards doesn't change it, so this can't loop.
      const group = this.el.closest('[data-fit-group]') as HTMLElement | null;
      const watched = group?.parentElement ?? this.el.closest('table') ?? this.el.parentElement;
      if (watched) {
        const ro = new ResizeObserver(() => this.fit());
        ro.observe(watched);
        inject(DestroyRef).onDestroy(() => ro.disconnect());
      }
    }
  }

  fit() {
    const group = this.el.closest('[data-fit-group]') as HTMLElement | null;
    const els = group ? (Array.from(group.querySelectorAll('[data-fit]')) as HTMLElement[]) : [this.el];
    for (const e of els) e.style.fontSize = '';
    group?.classList.remove('fit-stack');
    let size = sharedSize(els);
    // No layout (a test, or the page is hidden), or everything fits: leave the normal size.
    if (size == null) return;
    if (group && size.px < this.fitMin()) {
      group.classList.add('fit-stack');
      size = sharedSize(els);
      if (size == null) return;
    }
    if (size.px >= size.max) return;
    // A hair smaller than the exact fit, so rounding never clips the last digit.
    const px = `${Math.floor(size.px * 0.98 * 10) / 10}px`;
    for (const e of els) e.style.fontSize = px;
  }
}

/** The largest size at which every number fits its own box (the smallest of their fits). */
function sharedSize(els: HTMLElement[]): { px: number; max: number } | null {
  let px = Infinity;
  let max = 0;
  for (const e of els) {
    const room = e.clientWidth;
    if (!room) return null;
    const m = parseFloat(getComputedStyle(e).fontSize);
    max = Math.max(max, m);
    px = Math.min(px, m * Math.min(1, room / e.scrollWidth));
  }
  return px === Infinity ? null : { px, max };
}
