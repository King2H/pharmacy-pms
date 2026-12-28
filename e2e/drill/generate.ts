/**
 * Synthetic pharmacy data for the restore drill (#151 Part 3, docs/restore-drill.md), loaded through the API as the
 * pharmacy's own staff would, so the audit chain, the stock ledger and the attachments are the real ones. Run by
 * e2e/restore-drill.sh against a running production stack; never against a pharmacy's real server.
 *
 *   node e2e/drill/generate.ts load      products, stock, patients, prescriptions with scans, sales on closed shifts
 *   node e2e/drill/generate.ts sell      one sale, on the open shift or a new one: the "first sale" after a restore
 *   node e2e/drill/generate.ts report    today's day report and one prescription scan's SHA-256, as JSON
 *   node e2e/drill/generate.ts stream    sells without pause until the server goes away (#158, e2e/power-check.sh)
 *   node e2e/drill/generate.ts status    the system status, as JSON, read as the administrator (#188)
 *
 * Settings (environment): PMS_URL (https://localhost), NODE_EXTRA_CA_CERTS (Caddy's root certificate),
 * DRILL_ADMIN_PASSWORD (the one-time password create-admin printed; load only), DRILL_SALES (150000),
 * DRILL_SALES_PER_SHIFT (150), DRILL_PRODUCTS (1500), DRILL_PATIENTS (3000), DRILL_PRESCRIPTIONS (5000),
 * DRILL_SCAN_KB (150, average), DRILL_CONCURRENCY (6), DRILL_CONFIRMED (stream: the file of confirmed sales),
 * DRILL_STREAM_LIMIT (stream: stop after this many; no limit), DRILL_ADMIN_KEY_FILE (load: where to keep the
 * administrator's authenticator key; status: where to read it, for their second step).
 */
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, openSync, readFileSync, writeFileSync, writeSync } from 'node:fs';

const BASE = `${process.env.PMS_URL ?? 'https://localhost'}/api/v1`;
const OWNER = 'drillowner';
const OWNER_PASSWORD = 'drill owner password 2026';
const ADMIN_PASSWORD = 'drill administrator password 2026';
const setting = (name: string, fallback: number) => Number(process.env[name] ?? fallback);

/** The code an authenticator app shows now for a base32 key (RFC 6238: SHA-1, 30 seconds, 6 digits). */
function totp(secret: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...secret].map((char) => alphabet.indexOf(char).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac('sha1', key).update(counter).digest();
  const offset = mac[mac.length - 1]! & 0x0f;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

class Client {
  private cookie = '';
  private csrf = '';

  async login(username: string, password: string): Promise<void> {
    const response = await fetch(`${BASE}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    if (!response.ok) throw new Error(`login ${username}: ${response.status} ${await response.text()}`);
    this.cookie = response.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ');
    this.csrf = (await this.request('GET', '/auth/session')).csrfToken;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- untyped JSON from the API
  async request(method: string, path: string, body?: unknown, type = 'application/json'): Promise<any> {
    for (let attempt = 1; ; attempt += 1) {
      const response = await fetch(`${BASE}${path}`, {
        method,
        headers: {
          Cookie: this.cookie,
          'X-CSRF-Token': this.csrf,
          ...(body === undefined ? {} : { 'Content-Type': type }),
        },
        body:
          body === undefined
            ? undefined
            : body instanceof Uint8Array
              ? (body as Uint8Array<ArrayBuffer>)
              : JSON.stringify(body),
      });
      if (response.ok) return response.status === 204 ? null : response.json();
      const text = await response.text();
      // A dropped connection or a busy server is tried again; anything the API refused stops the drill.
      if (response.status >= 500 && attempt < 3) continue;
      throw new Error(`${method} ${path}: ${response.status} ${text}`);
    }
  }

  async bytes(path: string): Promise<Buffer> {
    const response = await fetch(`${BASE}${path}`, { headers: { Cookie: this.cookie } });
    if (!response.ok) throw new Error(`GET ${path}: ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
  }
}

const pick = <T>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)];
const between = (low: number, high: number) => low + Math.floor(Math.random() * (high - low + 1));
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Addis_Ababa' }).format(new Date());
const birr = (cents: number) => (cents / 100).toFixed(2);

/** Runs `count` tasks, `concurrency` at a time, reporting progress every `every` (0: quietly). */
async function inParallel(label: string, count: number, every: number, task: (i: number) => Promise<void>) {
  const concurrency = setting('DRILL_CONCURRENCY', 6);
  const started = Date.now();
  let next = 0;
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      while (next < count) {
        const i = next++;
        await task(i);
        if (every > 0 && (i + 1) % every === 0) {
          const rate = ((i + 1) / ((Date.now() - started) / 1000)).toFixed(0);
          console.log(`${label}: ${i + 1}/${count} (${rate}/s)`);
        }
      }
    }),
  );
  if (every > 0) console.log(`${label}: ${count} in ${((Date.now() - started) / 1000).toFixed(0)} s`);
}

/** A JPEG-headed scan of random bytes: phone photos are already compressed, so they neither shrink nor compress. */
function scan(): Uint8Array {
  const kb = setting('DRILL_SCAN_KB', 150);
  const body = randomBytes(between(kb * 512, kb * 1536));
  body.set([0xff, 0xd8, 0xff, 0xe0], 0);
  return body;
}

async function ownerClient(): Promise<Client> {
  const owner = new Client();
  await owner.login(OWNER, OWNER_PASSWORD);
  return owner;
}

async function cashMethod(owner: Client): Promise<string> {
  const methods = await owner.request('GET', '/payment-methods');
  return methods.paymentMethods.find((m: { kind: string }) => m.kind === 'cash').id;
}

/** Closes the shift, counting exactly the cash that should be in the drawer. */
async function closeShift(owner: Client, shiftId: string): Promise<void> {
  const shift = await owner.request('GET', `/shifts/${shiftId}`);
  const expected = Math.round(Number(shift.expectedCash) * 100);
  if (!Number.isFinite(expected)) throw new Error(`no expected cash on the shift: ${JSON.stringify(shift)}`);
  const denominations: Record<string, number> = {
    '200': Math.floor(expected / 20000),
    '1': Math.floor((expected % 20000) / 100),
    '0.50': Math.floor((expected % 100) / 50),
  };
  await owner.request('POST', `/shifts/${shiftId}/close`, { denominations });
}

async function load(): Promise<void> {
  const products = setting('DRILL_PRODUCTS', 1500);
  const sales = setting('DRILL_SALES', 150000);
  const patients = setting('DRILL_PATIENTS', 3000);
  const prescriptions = setting('DRILL_PRESCRIPTIONS', 5000);

  // The administrator sets up two-step sign-in (#170), chooses a password and adds the owner (separation of
  // duties: an administrator does not sell).
  const admin = new Client();
  await admin.login('admin', process.env.DRILL_ADMIN_PASSWORD ?? '');
  const { secret } = await admin.request('POST', '/auth/two-step/setup', {});
  await admin.request('POST', '/auth/two-step/confirm', { code: totp(secret) });
  // Only a check's throwaway installation keeps it, so that `status` can sign in as the administrator.
  if (process.env.DRILL_ADMIN_KEY_FILE) writeFileSync(process.env.DRILL_ADMIN_KEY_FILE, secret, { mode: 0o600 });
  await admin.request('POST', '/auth/password', {
    currentPassword: process.env.DRILL_ADMIN_PASSWORD,
    newPassword: ADMIN_PASSWORD,
  });
  // The drill measures the data, not the sign-in: its owner, who signs in again in every later step (sell, report,
  // stream), does so with the password alone. Two-step sign-in has its own journeys (e2e/journeys).
  await admin.request('PUT', '/settings/security.two_step_required', { scope: 'organization', value: false });
  const session = await admin.request('GET', '/auth/session');
  const roles = await admin.request('GET', '/roles');
  const ownerRole = roles.find((r: { code: string }) => r.code === 'owner');
  const created = await admin.request('POST', '/users', {
    username: OWNER,
    fullName: 'Drill Owner',
    language: 'en',
    roleIds: [ownerRole.id],
    branchIds: [session.branch.id],
  });
  const first = new Client();
  await first.login(OWNER, created.temporaryPassword);
  await first.request('POST', '/auth/password', {
    currentPassword: created.temporaryPassword,
    newPassword: OWNER_PASSWORD,
  });
  const owner = await ownerClient();

  // The catalogue: one sellable unit per product, with a price, and stock for three years of sales.
  const codes = Array.from({ length: products }, (_, i) => `DRL-${String(i + 1).padStart(5, '0')}`);
  await owner.request('POST', '/imports/products', {
    rows: codes.map((code, i) => ({
      row: i + 1,
      internal_code: code,
      brand_name: `Drill product ${code.slice(4)}`,
      category: 'medicine',
      product_class: 'otc',
    })),
    create: { generics: [], manufacturers: [] },
  });
  const units: { productId: string; unitId: string; cents: number }[] = [];
  await inParallel('products', products, 500, async (i) => {
    const found = await owner.request('GET', `/products?search=${codes[i]}`);
    const productId = found.products[0].id;
    const unit = await owner.request('POST', `/products/${productId}/units`, { nameEn: 'Pack', factor: 1 });
    const cents = between(2, 100) * 50;
    await owner.request('POST', `/products/${productId}/units/${unit.id}/prices`, { price: birr(cents) });
    units[i] = { productId, unitId: unit.id, cents };
  });
  await owner.request('POST', '/imports/opening-stock', {
    rows: codes.map((code, i) => ({
      row: i + 1,
      product_code: code,
      quantity: '20000',
      batch_no: `B${code.slice(4)}`,
      expiry: '2031-12',
      unit_cost: '1.00',
    })),
  });

  // Patients, prescribers and prescriptions, each with a scan.
  const prescriberIds: string[] = [];
  await inParallel('prescribers', 100, 100, async (i) => {
    prescriberIds[i] = (
      await owner.request('POST', '/prescribers', { fullName: `Dr Drill ${i + 1}`, profession: 'physician' })
    ).id;
  });
  const patientIds: string[] = [];
  await inParallel('patients', patients, 1000, async (i) => {
    patientIds[i] = (
      await owner.request('POST', '/patients', {
        fullName: `Drill patient ${i + 1}`,
        sex: i % 2 ? 'female' : 'male',
        ageYears: between(1, 90),
      })
    ).id;
  });
  await inParallel('prescriptions', prescriptions, 1000, async (i) => {
    const prescription = await owner.request('POST', '/prescriptions', {
      patientId: pick(patientIds),
      prescriberId: pick(prescriberIds),
      issueDate: today(),
      kind: 'normal',
      items: Array.from({ length: between(1, 3) }, () => ({
        productId: pick(units).productId,
        quantity: between(1, 30),
      })),
    });
    const path = `/prescriptions/${prescription.id}/attachments?fileName=scan-${i + 1}.jpg`;
    await owner.request('POST', path, scan(), 'image/jpeg');
  });

  // The sales, paid exactly in cash, on shifts of about one business day's sales each (DRILL_SALES_PER_SHIFT).
  const perShift = setting('DRILL_SALES_PER_SHIFT', 150);
  const methodId = await cashMethod(owner);
  const drawer = await owner.request('POST', '/cash-drawers', { name: 'Drill till' });
  const sale = async () => {
    const lines = new Map<number, number>();
    const count = between(1, 7);
    while (lines.size < count) lines.set(between(0, units.length - 1), between(1, 5));
    let cents = 0;
    for (const [i, quantity] of lines) cents += units[i].cents * quantity;
    await owner.request('POST', '/sales', {
      idempotencyKey: randomUUID(),
      lines: [...lines].map(([i, quantity]) => ({ unitId: units[i].unitId, quantity })),
      payments: [{ methodId, amount: birr(cents), tendered: birr(cents) }],
    });
  };
  const started = Date.now();
  for (let done = 0; done < sales; done += perShift) {
    const shift = await owner.request('POST', '/shifts', { drawerId: drawer.id, openingFloat: '500' });
    await inParallel('', Math.min(perShift, sales - done), 0, sale);
    await closeShift(owner, shift.id);
    const total = Math.min(done + perShift, sales);
    if (Math.floor(total / 5000) > Math.floor(done / 5000) || total === sales) {
      const seconds = (Date.now() - started) / 1000;
      console.log(
        `sales: ${total}/${sales} on ${Math.ceil(total / perShift)} shifts (${(total / seconds).toFixed(0)}/s)`,
      );
    }
  }
  console.log('Load complete.');
}

/** One cash sale on a new shift: the first sale after a restore, or work lost after a backup. */
async function sell(): Promise<void> {
  const owner = await ownerClient();
  const methodId = await cashMethod(owner);
  // A shift left open (by an earlier sale, or restored with the database) is what the counter sells on next.
  let shift = (await owner.request('GET', '/shifts/current')).shift;
  if (!shift) {
    const drawer = (await owner.request('GET', '/cash-drawers')).drawers[0];
    shift = await owner.request('POST', '/shifts', { drawerId: drawer.id, openingFloat: '500' });
  }
  const found = await owner.request('GET', '/products?search=DRL-00001');
  const productId = found.products[0].id;
  const unit = (await owner.request('GET', `/counter/products/${productId}`)).units[0];
  const price: string = unit.price;
  const sale = await owner.request('POST', '/sales', {
    idempotencyKey: randomUUID(),
    lines: [{ unitId: unit.id, quantity: 1 }],
    payments: [{ methodId, amount: price, tendered: price }],
  });
  console.log(`Sale ${sale.number}: ${sale.total} birr (shift ${shift.number}).`);
}

/** Today's day report and the newest prescription scan's fingerprint, to compare before and after the restore. */
async function report(): Promise<void> {
  const owner = await ownerClient();
  const day = await owner.request('GET', `/day-close?businessDate=${today()}`);
  const list = await owner.request('GET', '/prescriptions?limit=1');
  const prescription = await owner.request('GET', `/prescriptions/${list.prescriptions[0].id}`);
  const attachment = prescription.attachments[0];
  const content = await owner.bytes(`/prescriptions/${prescription.id}/attachments/${attachment.id}`);
  const sha256 = createHash('sha256').update(content).digest('hex');
  console.log(JSON.stringify({ day, scan: { id: attachment.id, bytes: content.length, sha256 } }));
}

/**
 * Counters selling without pause, DRILL_CONCURRENCY at a time, until the server goes away (a power cut in
 * e2e/power-check.sh). Each sale the API confirmed is written to DRILL_CONFIRMED and flushed to disk before the next
 * one starts, so the file lists exactly what a cashier would have handed a receipt for. A request cut off by the
 * power is not in it: whether that sale was committed is not known, which is the case a counter has to live with.
 */
async function stream(): Promise<void> {
  const path = process.env.DRILL_CONFIRMED;
  if (!path) throw new Error('Set DRILL_CONFIRMED to the file for the confirmed sales.');
  const owner = await ownerClient();
  const methodId = await cashMethod(owner);
  // After a power cut the shift is still open; selling on it is what the counter does next.
  let shift = (await owner.request('GET', '/shifts/current')).shift;
  if (!shift) {
    const drawer = (await owner.request('GET', '/cash-drawers')).drawers[0];
    shift = await owner.request('POST', '/shifts', { drawerId: drawer.id, openingFloat: '500' });
  }
  const found = await owner.request('GET', '/products?search=DRL-0000');
  const units = await Promise.all(
    found.products.map(async (p: { id: string }) => (await owner.request('GET', `/counter/products/${p.id}`)).units[0]),
  );
  const file = openSync(path, 'a');
  const limit = setting('DRILL_STREAM_LIMIT', Infinity);
  let confirmed = 0;
  let stopped = false;
  const counter = async () => {
    while (!stopped && confirmed < limit) {
      const unit = pick(units);
      let sale;
      try {
        sale = await owner.request('POST', '/sales', {
          idempotencyKey: randomUUID(),
          lines: [{ unitId: unit.id, quantity: 1 }],
          payments: [{ methodId, amount: unit.price, tendered: unit.price }],
        });
      } catch (error) {
        stopped = true;
        const message = (error as Error).message.split('\n')[0];
        // A refusal (4xx) is a failure; anything else means the server went away, which ends the run.
        if (/: 4\d\d /.test(message)) throw error;
        console.log(`Counters stopped: ${message}`);
        return;
      }
      writeSync(file, `${sale.id} ${sale.number} ${sale.total}\n`);
      fsyncSync(file);
      confirmed += 1;
    }
  };
  await Promise.all(Array.from({ length: setting('DRILL_CONCURRENCY', 6) }, counter));
  closeSync(file);
  console.log(`${confirmed} sales confirmed on shift ${shift.number}.`);
}

/**
 * The system status (#155, #188), which only the administrator may read. Their second step waits for a fresh
 * code: the one the last sign-in used is refused again within its 30 seconds.
 */
async function status(): Promise<void> {
  const secret = readFileSync(process.env.DRILL_ADMIN_KEY_FILE ?? '', 'utf8').trim();
  const admin = new Client();
  await admin.login('admin', ADMIN_PASSWORD);
  await new Promise((resolve) => setTimeout(resolve, 30_000 - (Date.now() % 30_000) + 500));
  await admin.request('POST', '/auth/two-step/verify', { code: totp(secret) });
  console.log(JSON.stringify(await admin.request('GET', '/system/status')));
}

const command = process.argv[2];
const commands: Record<string, () => Promise<void>> = { load, sell, report, stream, status };
if (!commands[command]) {
  console.error('Usage: node e2e/drill/generate.ts load|sell|report|stream|status');
  process.exit(2);
}
await commands[command]();
