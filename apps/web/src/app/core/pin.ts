/**
 * 4-digit PINs are never stored or sent as they are: only a PBKDF2 hash with a
 * random salt, made on the device. Used for the phone's own screen lock and for
 * the site tablet's PINs (loaders, and owners' or the manager's tablet PIN).
 */
const PIN_ITERATIONS = 150_000;

export function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const a = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const b of a) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function pinHash(pin: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromB64url(salt), iterations: PIN_ITERATIONS }, key, 256);
  return b64url(bits);
}

/** A new salt and hash for a PIN. */
export async function newPinHash(pin: string): Promise<{ salt: string; hash: string }> {
  const salt = b64url(crypto.getRandomValues(new Uint8Array(16)));
  return { salt, hash: await pinHash(pin, salt) };
}

/** Four digits, and not all the same or in a simple run (1111, 1234, 4321). */
export function pinTooEasy(pin: string): boolean {
  if (!/^\d{4}$/.test(pin)) return true;
  if (/^(\d)\1{3}$/.test(pin)) return true;
  return '0123456789'.includes(pin) || '9876543210'.includes(pin);
}
