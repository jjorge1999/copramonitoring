/**
 * Make the web app feel like an installed app: a quick second tap on empty
 * space doesn't zoom the page (iPhone Safari ignores `touch-action` there),
 * and a double click selects nothing. Buttons, links and fields are left
 * alone, so a fast PIN or a quick second tap on a button still counts; CSS
 * `touch-action: manipulation` already stops zoom on those. Pinch zoom is off
 * too (the owners asked): the viewport says so, and since iPhone Safari ignores
 * that, two-finger gestures are stopped here. One-finger scrolling is never touched.
 */
const DOUBLE_TAP_MS = 300;
const KEEP = 'input, textarea, select, button, a, label, [contenteditable], [role="button"]';

export function installAppFeel(doc: Document = document): () => void {
  let last = 0;
  const onTouchEnd = (e: TouchEvent) => {
    if (e.touches.length > 0 || e.changedTouches.length !== 1) return; // pinch and multi-finger: leave them
    const now = e.timeStamp || Date.now();
    const target = e.target as Element | null;
    const quick = now - last < DOUBLE_TAP_MS;
    last = now;
    if (quick && !target?.closest?.(KEEP)) e.preventDefault();
  };
  const onDblClick = (e: MouseEvent) => {
    const target = e.target as Element | null;
    if (!target?.closest?.('input, textarea, [contenteditable]')) e.preventDefault();
  };
  // Two fingers moving is a pinch; one finger is a scroll and is left alone.
  const onTouchMove = (e: TouchEvent) => {
    if (e.touches.length > 1) e.preventDefault();
  };
  // iPhone Safari's own pinch events.
  const onGesture = (e: Event) => e.preventDefault();
  doc.addEventListener('touchend', onTouchEnd, { passive: false });
  doc.addEventListener('touchmove', onTouchMove, { passive: false });
  doc.addEventListener('gesturestart', onGesture, { passive: false });
  doc.addEventListener('gesturechange', onGesture, { passive: false });
  doc.addEventListener('dblclick', onDblClick);
  return () => {
    doc.removeEventListener('touchend', onTouchEnd);
    doc.removeEventListener('touchmove', onTouchMove);
    doc.removeEventListener('gesturestart', onGesture);
    doc.removeEventListener('gesturechange', onGesture);
    doc.removeEventListener('dblclick', onDblClick);
  };
}
