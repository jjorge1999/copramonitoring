// Test people on the test site, fresh setup codes for them, and (once) demo
// books with big amounts. The codes are encrypted with codes-pub.pem before
// they reach the (public) job log, so only the holder of the matching private
// key can read them. Re-running makes new codes for the same people.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';

const base = process.env.TEST_SITE_URL;
const key = process.env.TEST_ADMIN_KEY;
const people = [
  ['Test Owner', 'owner'],
  ['Test Manager', 'manager'],
  ['Test Tablet', 'site'],
];

async function call(method, path, body, headers = { 'x-admin-key': key }) {
  for (let i = 0; i < 20; i++) {
    const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
    if (res.ok) return res.json();
    if (res.status !== 401 && res.status < 500) throw new Error(`${path}: ${res.status} ${await res.text()}`);
    // A new deployment can take a moment to see its secret.
    await new Promise((r) => setTimeout(r, 6000));
  }
  throw new Error(`${path} kept failing`);
}

const existing = (await call('GET', '/api/admin/users')).users;
const ids = {};
for (const [name, role] of [...people, ['Demo Seeder', 'owner']]) {
  ids[name] = existing.find((u) => u.name === name && !u.disabled_at)?.id ?? (await call('POST', '/api/admin/users', { name, role })).id;
}

// Demo books, once: ₱1,000,129,999.99 in, less the ₱130,000 advance, leaves cash of
// ₱999,999,999.99; the manager holding ₱1,234,567.89,
// and a ₱130,000 advance to a farmer, so big numbers show on every card.
if (!existing.some((u) => u.name === 'Demo Seeder')) {
  const { code } = await call('POST', '/api/admin/enroll-codes', { userId: ids['Demo Seeder'] });
  const { token } = await call('POST', '/api/enroll', { code, deviceName: 'Seeder' }, {});
  const at = () => new Date().toISOString();
  const cmd = (type, payload) => ({ id: randomUUID(), type, at: at(), payload });
  const SIG = 'data:image/png;base64,' + 'A'.repeat(200);
  const farmer = cmd('add_farmer', { name: 'Pedro Santos' });
  const adv = cmd('advance_create', { partyType: 'farmer', partyId: farmer.id, amountCents: 130_000_00, dueDate: '2099-01-31', repayment: 'cash' });
  const commands = [
    ...Array.from({ length: 10 }, () => cmd('cash_in', { category: 'capital_in', amountCents: 100_000_000_00 })),
    cmd('cash_in', { category: 'capital_in', amountCents: 129_999_99 }),
    cmd('set_buy_price', { centsPerKg: 45_00 }),
    farmer,
    cmd('cash_out', { category: 'give_cash', amountCents: 1_234_567_89, toHolder: ids['Test Manager'] }),
    adv,
    cmd('advance_sign', { advanceId: adv.id, termsText: 'Pedro Santos borrows ₱130,000.00.', borrowerSignature: SIG, ownerSignature: SIG }),
  ];
  const r = await call('POST', '/api/commands', { commands }, { authorization: `Bearer ${token}` });
  const bad = r.results.filter((x) => !x.ok);
  console.log(bad.length ? `demo books: ${bad.length} refused: ${JSON.stringify(bad)}` : 'demo books: saved');
}

const lines = [];
for (const [name, role] of people) {
  for (let i = 1; i <= 3; i++) {
    const { code } = await call('POST', '/api/admin/enroll-codes', { userId: ids[name] });
    lines.push(`${role} ${i}: ${code}`);
  }
}
const seal = (pem) =>
  execFileSync('openssl', ['pkeyutl', '-encrypt', '-pubin', '-inkey', pem, '-pkeyopt', 'rsa_padding_mode:oaep', '-pkeyopt', 'rsa_oaep_md:sha256'], { input: lines.join('\n') }).toString('base64');
console.log('SEALED_CODES=' + seal('.github/test-site/codes-pub.pem'));

// A scheduled check (or any session without the kept private key) makes a
// throwaway key pair, commits only its public half as run-pub.pem, finds
// the test-site run for that commit and reads this line back with the
// private half, which never leaves that session.
if (existsSync('.github/test-site/run-pub.pem')) {
  try {
    console.log('SEALED_CODES_RUN=' + seal('.github/test-site/run-pub.pem'));
  } catch (e) {
    console.log('SEALED_CODES_RUN failed: run-pub.pem is not a usable RSA public key');
  }
}
