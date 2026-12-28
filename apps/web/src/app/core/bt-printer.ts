/**
 * Phase 5: print a ticket on a small Bluetooth thermal printer from the phone,
 * through Web Bluetooth (Chrome on Android; not on iPhone). No paid service.
 * Not yet tried on a real printer: if a printer does not show up or prints
 * nothing, use the normal Print button. The service ids below are the ones
 * the common 58 mm ESC/POS printers sold in the Philippines use.
 */

const PRINTER_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '0000ff00-0000-1000-8000-00805f9b34fb',
];

/** Bytes per write: small, because these printers have small buffers. */
const CHUNK = 100;

interface BtCharacteristic {
  properties: { write: boolean; writeWithoutResponse: boolean };
  writeValue(data: BufferSource): Promise<void>;
}
interface BtService {
  getCharacteristics(): Promise<BtCharacteristic[]>;
}
interface BtServer {
  getPrimaryServices(): Promise<BtService[]>;
  disconnect(): void;
}
interface BtDevice {
  gatt?: { connect(): Promise<BtServer> };
}
interface BtNavigator {
  bluetooth?: { requestDevice(o: { acceptAllDevices: boolean; optionalServices: string[] }): Promise<BtDevice> };
}

export function bluetoothPrinterAvailable(): boolean {
  return typeof navigator !== 'undefined' && !!(navigator as unknown as BtNavigator).bluetooth;
}

/** Asks the person to pick the printer (the phone shows its own list), then sends the bytes. */
export async function printBluetooth(bytes: Uint8Array): Promise<void> {
  const bt = (navigator as unknown as BtNavigator).bluetooth;
  if (!bt) throw new Error('no_bluetooth');
  const device = await bt.requestDevice({ acceptAllDevices: true, optionalServices: PRINTER_SERVICES });
  if (!device.gatt) throw new Error('no_printer');
  const server = await device.gatt.connect();
  try {
    let target: BtCharacteristic | null = null;
    for (const s of await server.getPrimaryServices()) {
      for (const c of await s.getCharacteristics()) {
        if (c.properties.write || c.properties.writeWithoutResponse) {
          target = c;
          break;
        }
      }
      if (target) break;
    }
    if (!target) throw new Error('no_printer');
    for (let i = 0; i < bytes.length; i += CHUNK) await target.writeValue(bytes.slice(i, i + CHUNK));
  } finally {
    server.disconnect();
  }
}

/**
 * Send text to a chat app with the phone's own share sheet (Messenger, Viber,
 * SMS: whatever the phone has), or copy it when there is no share sheet.
 * Nothing goes through our server and nothing costs money.
 */
export async function shareText(text: string): Promise<'shared' | 'copied' | 'failed'> {
  const nav = navigator as Navigator & { share?: (d: { text: string }) => Promise<void> };
  try {
    if (nav.share) {
      await nav.share({ text });
      return 'shared';
    }
    await nav.clipboard.writeText(text);
    return 'copied';
  } catch {
    return 'failed';
  }
}
