import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, request as playwright, test, type APIRequestContext } from '@playwright/test';
import { am } from '../../apps/web/src/i18n/am.js';
import { en } from '../../apps/web/src/i18n/en.js';
import { api } from '../support/api.js';
import { addUser, choosePassword, enterTwoStepCode, setUpTwoStep, signIn } from '../support/ui.js';

/**
 * The counter at peak (#175, CA-10; NFR-1): six tills sell at once while the back office opens reports, and the
 * day is closed at the end. Each till is its own cashier with an open shift. A sale is what the counter screen
 * sends: product searches while the cashier types, the product's counter details once picked, then the sale paid
 * in cash. Timings are taken at the client, through Caddy over HTTPS, as a counter PC sees them.
 *
 * Runs after the first-installation journey (e2e/load.config.ts), on demand: `npm run test:load`.
 */

const TILLS = Number(process.env.LOAD_TILLS ?? 6);
const SECONDS = Number(process.env.LOAD_SECONDS ?? 300);
const PRODUCTS = Number(process.env.LOAD_PRODUCTS ?? 1000);
/** Pauses that stand for the cashier and the customer; short, so a till sells far faster than a busy hour. */
const KEY_PAUSE_MS = 300;
const LINE_PAUSE_MS = 1000;
const SALE_PAUSE_MS = 4000;
const REPORT_EVERY_MS = 10_000;

const SALE_P95_MS = 500;
const SEARCH_P95_MS = 200;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;
const between = (low: number, high: number) => low + Math.floor(Math.random() * (high - low + 1));

/** Names that share their first letters with a few others, as brand names do, so a search finds several. */
const SYLLABLES = ['ba', 'ce', 'da', 'fe', 'ga', 'ka', 'la', 'ma', 'na', 'pa', 'ra', 'sa', 'ta', 've', 'za'];
const brandName = (index: number) =>
  [SYLLABLES[index % 15], SYLLABLES[Math.floor(index / 15) % 15], SYLLABLES[Math.floor(index / 225) % 15]]
    .join('')
    .replace(/^./, (first) => first.toUpperCase()) + ` ${100 + (index % 9) * 50} mg`;

type Kind = 'sale' | 'search' | 'counter product' | 'report' | 'day close';
interface Timing {
  kind: Kind;
  what: string;
  ms: number;
  status: number;
}

const timings: Timing[] = [];

/** A user's JSON calls, each timed; a call that fails is recorded with its status, and the run carries on. */
async function timed(context: APIRequestContext) {
  let csrf = '';
  const refresh = async () => {
    csrf = (await (await context.get('/api/v1/auth/session')).json()).csrfToken;
  };
  const call = async (kind: Kind | null, method: 'get' | 'post', path: string, data?: object) => {
    const started = performance.now();
    const response = await context[method](`/api/v1${path}`, {
      headers: { 'X-CSRF-Token': csrf },
      ...(data ? { data } : {}),
      failOnStatusCode: false,
    });
    const ms = performance.now() - started;
    const body = response.status() === 204 ? null : await response.json().catch(() => null);
    if (kind)
      timings.push({ kind, what: path.split('?')[0]!.replace(/[0-9a-f-]{36}/g, ':id'), ms, status: response.status() });
    if (!response.ok()) console.log(`${method.toUpperCase()} ${path}: ${response.status()} ${JSON.stringify(body)}`);
    return { ok: response.ok(), status: response.status(), body };
  };
  await refresh();
  return { call, refresh };
}

/** Percentile by the nearest-rank method. */
const percentile = (sorted: number[], p: number) =>
  sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]! : NaN;

function summarise(kind: Kind) {
  const list = timings.filter((timing) => timing.kind === kind);
  const ms = list.map((timing) => timing.ms).sort((a, b) => a - b);
  const round = (value: number) => Math.round(value * 10) / 10;
  return {
    count: list.length,
    failed: list.filter((timing) => timing.status >= 400).length,
    p50: round(percentile(ms, 50)),
    p95: round(percentile(ms, 95)),
    p99: round(percentile(ms, 99)),
    max: round(ms.at(-1) ?? NaN),
  };
}

/** CPU and memory of the stack's containers, every few seconds while the tills sell. */
function sampleServer(root: string) {
  const run = promisify(execFile);
  const samples: { at: number; name: string; cpu: number; memMiB: number }[] = [];
  let stopped = false;
  const toMiB = (text: string) => {
    const value = parseFloat(text);
    if (text.endsWith('GiB')) return value * 1024;
    if (text.endsWith('KiB') || text.endsWith('kB')) return value / 1024;
    return value;
  };
  const loop = (async () => {
    while (!stopped) {
      try {
        const { stdout } = await run(
          'docker',
          ['stats', '--no-stream', '--format', '{{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}'],
          { cwd: root },
        );
        for (const line of stdout.trim().split('\n')) {
          const [name, cpu, mem] = line.split('\t');
          if (!name || !cpu || !mem) continue;
          samples.push({ at: Date.now(), name, cpu: parseFloat(cpu), memMiB: toMiB(mem.split(' / ')[0]!) });
        }
      } catch {
        // No docker here (a remote server): the timings still count.
        return;
      }
      await sleep(5000);
    }
  })();
  return async () => {
    stopped = true;
    await loop;
    const names = [...new Set(samples.map((sample) => sample.name))].sort();
    return names.map((name) => {
      const mine = samples.filter((sample) => sample.name === name);
      const mean = (values: number[]) => Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10;
      return {
        name,
        samples: mine.length,
        cpuMeanPercent: mean(mine.map((sample) => sample.cpu)),
        cpuMaxPercent: Math.max(...mine.map((sample) => sample.cpu)),
        memMaxMiB: Math.round(Math.max(...mine.map((sample) => sample.memMiB))),
      };
    });
  };
}

test(`counter load: ${TILLS} tills at peak, with reports and the day close`, async ({ page, baseURL }, testInfo) => {
  test.setTimeout((SECONDS + 900) * 1000);

  // The administrator adds the owner, who signs in with two-step sign-in and chooses a password (as journey 02).
  await page.goto('/');
  await signIn(page, 'admin', 'administrator password 2026');
  await enterTwoStepCode(page, en, 'admin');
  await expect(page.getByRole('navigation')).toBeVisible();
  const temporary = await addUser(page, en, { username: 'selam', fullName: 'Selam Bekele', role: 'Owner / Manager' });
  await page.getByRole('button', { name: en.nav.logout }).click();
  await page.goto('/');
  await signIn(page, 'selam', temporary);
  await setUpTwoStep(page, am, 'selam');
  await page.getByRole('button', { name: 'English' }).click();
  await choosePassword(page, en, temporary, 'owner password 2026');
  const shop = await api(page.request);

  // A pilot-sized catalogue: each product with a unit, a price and plenty of stock.
  const codes = Array.from({ length: PRODUCTS }, (_, index) => `LD-${String(index + 1).padStart(5, '0')}`);
  await shop.post('/imports/products', {
    rows: codes.map((code, index) => ({
      internal_code: code,
      brand_name: brandName(index),
      category: 'medicine',
      product_class: 'otc',
    })),
    create: { generics: [], manufacturers: [] },
  });
  const products: { id: string; brandName: string; internalCode: string }[] = [];
  for (let pageNo = 1; products.length < PRODUCTS; pageNo += 1) {
    const listed = await shop.get(`/products?status=active&pageSize=200&page=${pageNo}`);
    if (listed.products.length === 0) break;
    products.push(
      ...listed.products.filter((product: { internalCode: string }) => product.internalCode.startsWith('LD-')),
    );
  }
  expect(products).toHaveLength(PRODUCTS);
  const catalogue: { id: string; unitId: string; price: number; name: string }[] = [];
  for (const product of products) {
    const unit = await shop.post(`/products/${product.id}/units`, { nameEn: 'Tablet', factor: 1 });
    const price = between(2, 60);
    await shop.post(`/products/${product.id}/units/${unit.id}/prices`, { price: String(price) });
    catalogue.push({ id: product.id, unitId: unit.id, price, name: product.brandName });
  }
  for (let start = 0; start < codes.length; start += 500) {
    await shop.post('/imports/opening-stock', {
      rows: codes.slice(start, start + 500).map((code, index) => ({
        product_code: code,
        quantity: '100000',
        batch_no: `LB${start + index}`,
        expiry: '2029-12',
        unit_cost: '1.00',
      })),
    });
  }

  // Six cashiers, each with a drawer, signed in on their own till with their own password and shift.
  const roles: { id: string; code: string }[] = await shop.get('/roles');
  const cashierRole = roles.find((role) => role.code === 'cashier')!.id;
  const { paymentMethods: methods } = (await shop.get('/payment-methods')) as {
    paymentMethods: { id: string; kind: string }[];
  };
  const cash = methods.find((method) => method.kind === 'cash')!.id;
  const tills: { context: APIRequestContext; cashier: Awaited<ReturnType<typeof timed>>; shiftId: string }[] = [];
  for (let till = 1; till <= TILLS; till += 1) {
    const user = await shop.post('/users', {
      username: `till${till}`,
      fullName: `Cashier ${till}`,
      language: 'en',
      roleIds: [cashierRole],
      branchIds: [shop.branchId],
    });
    const drawer = await shop.post('/cash-drawers', { name: `Till ${till}` });
    const context = await playwright.newContext({ baseURL, ignoreHTTPSErrors: true });
    const signedIn = await context.post('/api/v1/auth/login', {
      data: { username: `till${till}`, password: user.temporaryPassword },
    });
    expect(signedIn.status(), await signedIn.text()).toBe(200);
    const cashier = await timed(context);
    const changed = await cashier.call(null, 'post', '/auth/password', {
      currentPassword: user.temporaryPassword,
      newPassword: `till ${till} password 2026`,
    });
    expect(changed.ok, JSON.stringify(changed.body)).toBe(true);
    await cashier.refresh();
    const shift = await cashier.call(null, 'post', '/shifts', { drawerId: drawer.id, openingFloat: '500' });
    expect(shift.ok, JSON.stringify(shift.body)).toBe(true);
    tills.push({ context, cashier, shiftId: shift.body.id as string });
  }
  const office = await timed(page.request);

  // Peak: every till sells until the time is up; the back office opens a report every few seconds.
  const stopSampling = sampleServer(join(import.meta.dirname, '..', '..'));
  const ends = Date.now() + SECONDS * 1000;
  let sales = 0;
  const sell = async (till: (typeof tills)[number]) => {
    await sleep(between(0, SALE_PAUSE_MS));
    while (Date.now() < ends) {
      const lines = [];
      let total = 0;
      for (let line = between(1, 5); line > 0; line -= 1) {
        const product = pick(catalogue);
        // The search box asks from the second letter; the cashier types a few.
        for (const length of [3, 5]) {
          const typed = encodeURIComponent(product.name.slice(0, length));
          await till.cashier.call('search', 'get', `/products?search=${typed}&status=active&pageSize=8`);
          await sleep(KEY_PAUSE_MS);
        }
        await till.cashier.call('counter product', 'get', `/counter/products/${product.id}`);
        const quantity = between(1, 3);
        lines.push({ unitId: product.unitId, quantity });
        total += product.price * quantity;
        await sleep(LINE_PAUSE_MS);
      }
      // The customer hands over the next round amount; the change is worked out from it.
      const paid = Math.ceil(total / 50) * 50;
      const sale = await till.cashier.call('sale', 'post', '/sales', {
        idempotencyKey: randomUUID(),
        lines,
        payments: [{ methodId: cash, amount: String(total), tendered: String(paid) }],
      });
      if (sale.ok) sales += 1;
      await sleep(SALE_PAUSE_MS);
    }
  };
  const today = new Date().toISOString().slice(0, 10);
  const reports = [
    '/dashboard',
    `/reports/sales?from=${today}&to=${today}`,
    `/reports/sales?from=${today}&to=${today}&groupBy=product`,
    '/stock-valuation',
    '/day-close',
  ];
  const backOffice = async () => {
    for (let turn = 0; Date.now() < ends; turn += 1) {
      await office.call('report', 'get', reports[turn % reports.length]!);
      await sleep(REPORT_EVERY_MS);
    }
  };
  await Promise.all([...tills.map(sell), backOffice()]);
  const server = await stopSampling();

  // The end of the day: each cashier counts their drawer, then the owner closes the day.
  for (const till of tills) {
    const closed = await till.cashier.call(null, 'post', `/shifts/${till.shiftId}/close`, {
      denominations: { '200': 10 },
      varianceNote: 'Load test count',
    });
    expect(closed.ok, JSON.stringify(closed.body)).toBe(true);
    await till.context.dispose();
  }
  const { businessDate } = (await office.call(null, 'get', '/day-close')).body as { businessDate: string };
  const dayClosed = await office.call('day close', 'post', '/day-close', { businessDate });
  expect(dayClosed.ok, JSON.stringify(dayClosed.body)).toBe(true);

  const results = {
    tills: TILLS,
    seconds: SECONDS,
    products: PRODUCTS,
    salesCompleted: sales,
    salesPerMinute: Math.round((sales / SECONDS) * 60 * 10) / 10,
    sale: summarise('sale'),
    search: summarise('search'),
    counterProduct: summarise('counter product'),
    report: summarise('report'),
    reportsByPath: Object.fromEntries(
      [...new Set(timings.filter((t) => t.kind === 'report').map((t) => t.what))].map((what) => {
        const ms = timings.filter((t) => t.kind === 'report' && t.what === what).map((t) => t.ms);
        return [what, { count: ms.length, maxMs: Math.round(Math.max(...ms)) }];
      }),
    ),
    dayCloseMs: Math.round(timings.find((timing) => timing.kind === 'day close')!.ms),
    server,
  };
  const file = testInfo.outputPath('load-results.json');
  writeFileSync(file, JSON.stringify(results, null, 2));
  await testInfo.attach('load results', { path: file, contentType: 'application/json' });
  console.log(JSON.stringify(results, null, 2));

  expect(sales, 'sales completed').toBeGreaterThan(0);
  expect
    .soft(
      timings.filter((timing) => timing.status >= 400),
      'failed requests',
    )
    .toEqual([]);
  expect.soft(results.sale.p95, `sale completion p95 (ms), NFR-1: under ${SALE_P95_MS}`).toBeLessThan(SALE_P95_MS);
  expect.soft(results.search.p95, `product search p95 (ms), NFR-1: under ${SEARCH_P95_MS}`).toBeLessThan(SEARCH_P95_MS);
});
