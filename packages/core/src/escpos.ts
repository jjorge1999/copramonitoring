/**
 * Phase 5: bytes for a small Bluetooth thermal printer (58 mm, 32 characters
 * a line) speaking ESC/POS, the command set almost all cheap receipt printers
 * use. Text is folded to plain ASCII because most of these printers have no ₱
 * sign or accented letters.
 */

export interface ReceiptLine {
  left: string;
  /** Printed flush right on the same line (an amount). */
  right?: string;
  bold?: boolean;
  /** Centered, for the heading. */
  center?: boolean;
}

const ESC = 0x1b;
const GS = 0x1d;

/** Plain ASCII the printer can show: ₱ → P, curly quotes straight, accents dropped. */
export function asciiFold(s: string): string {
  return s
    .replace(/₱/g, 'P')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[−–—]/g, '-')
    .replace(/→/g, '->')
    .replace(/·/g, '-')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/g, '?');
}

/** Lines of at most `width` characters: a long left text wraps, the right text stays on the last line. */
export function layoutLine(line: ReceiptLine, width = 32): string[] {
  const left = asciiFold(line.left).trim();
  const right = line.right != null ? asciiFold(line.right).trim() : '';
  const words = left.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let cur = '';
  for (const w of words) {
    const word = w.length > width ? w.slice(0, width) : w;
    if (!cur) cur = word;
    else if (cur.length + 1 + word.length <= width) cur += ' ' + word;
    else {
      out.push(cur);
      cur = word;
    }
  }
  if (right) {
    if (cur.length + 1 + right.length <= width) out.push(cur + ' '.repeat(width - cur.length - right.length) + right);
    else {
      if (cur) out.push(cur);
      out.push(' '.repeat(Math.max(0, width - right.length)) + right.slice(0, width));
    }
  } else if (cur || !out.length) out.push(cur);
  if (line.center) return out.map((l) => ' '.repeat(Math.floor((width - l.length) / 2)) + l);
  return out;
}

/** The whole receipt as ESC/POS bytes: reset, the lines, a few blank lines to tear off, and a cut where the printer has a cutter. */
export function escposReceipt(lines: readonly ReceiptLine[], width = 32): Uint8Array {
  const bytes: number[] = [ESC, 0x40];
  for (const line of lines) {
    if (line.bold) bytes.push(ESC, 0x45, 1);
    for (const l of layoutLine(line, width)) {
      for (const ch of l) bytes.push(ch.charCodeAt(0));
      bytes.push(0x0a);
    }
    if (line.bold) bytes.push(ESC, 0x45, 0);
  }
  bytes.push(0x0a, 0x0a, 0x0a, GS, 0x56, 1);
  return Uint8Array.from(bytes);
}
