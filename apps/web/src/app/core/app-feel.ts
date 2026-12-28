/**
 * Make the web app feel like an installed app: a quick second tap on empty
 * space doesn't zoom the page (iPhone Safari ignores `touch-action` there),
 * and a double click selects nothing. Buttons, links and fields are left
 * alone, so a fast PIN or a quick second tap on a button still counts; CSS
 * `touch-action: manipulation` already stops zoom on those. Pinch zoom stays.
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
  doc.addEventListener('touchend', onTouchEnd, { passive: false });
  doc.addEventListener('dblclick', onDblClick);
  return () => {
    doc.removeEventListener('touchend', onTouchEnd);
    doc.removeEventListener('dblclick', onDblClick);
  };
}
