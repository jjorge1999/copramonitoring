import { DestroyRef, Directive, ElementRef, afterRenderEffect, inject, input } from '@angular/core';

/**
 * Keeps a whole number in its box, with every digit shown: ₱12,345,678.90 is
 * never cut, wrapped, scrolled or shortened to "₱12.3M". The text shrinks
 * from its normal size to fit. If it would get smaller than `fitMin` pixels,
 * the box marked `data-fit-wide` (a dashboard card) takes a full row instead
 * of half a row, and the text fits that.
 *
 * Use: <span class="tile-value" [appFit]="value">{{ value }}</span>
 * The input is the text, so the fit runs again whenever the number changes.
 */
@Directive({ selector: '[appFit]' })
export class FitText {
  readonly appFit = input<unknown>('');
  readonly fitMin = input(22);
  private el = inject(ElementRef).nativeElement as HTMLElement;

  constructor() {
    afterRenderEffect(() => {
      this.appFit();
      this.fitMin();
      this.fit();
    });
    if (typeof ResizeObserver !== 'undefined') {
      // Watch the space the card sits in; a card going full-width doesn't change it, so this can't loop.
      const host = this.el.closest('[data-fit-wide]') as HTMLElement | null;
      const watched = host?.parentElement ?? this.el.closest('table') ?? this.el.parentElement;
      if (watched) {
        const ro = new ResizeObserver(() => this.fit());
        ro.observe(watched);
        inject(DestroyRef).onDestroy(() => ro.disconnect());
      }
    }
  }

  fit() {
    const el = this.el;
    const host = el.closest('[data-fit-wide]') as HTMLElement | null;
    el.style.fontSize = '';
    host?.classList.remove('fit-wide');
    const room = el.clientWidth;
    // No layout (a test, or the page is hidden): leave the normal size.
    if (!room) return;
    const max = parseFloat(getComputedStyle(el).fontSize);
    const need = el.scrollWidth;
    if (need <= room) return;
    let size = max * (room / need);
    if (size < this.fitMin() && host) {
      host.classList.add('fit-wide');
      const wide = el.clientWidth;
      if (need <= wide) return;
      size = max * (wide / need);
    }
    // A hair smaller than the exact fit, so rounding never clips the last digit.
    el.style.fontSize = `${Math.floor(size * 0.98 * 10) / 10}px`;
  }
}
