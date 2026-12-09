import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { datasetBarcode, generateReferenceDataset, loadReferenceDataset } from '../../db/referenceDataset.js';
import { withTransaction } from '../../db/tx.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { setupInstallation } from '../organization/organization.service.js';

/**
 * NFR-1 / FR-POS-1: product search answers within 200 ms at the 95th percentile on the reference catalogue of
 * 15,000 products, measured end to end through the API (session check, query, JSON), as the counter calls it.
 */
const P95_LIMIT_MS = 200;
const PRODUCTS = 15_000;

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
let app: ReturnType<typeof createApp>;
let cashier: Signed;
const dataset = generateReferenceDataset({ products: PRODUCTS });

beforeAll(async () => {
  await resetBusinessData(owner);
  const {
    branch: { id: branchId },
  } = await setupInstallation(db, setupRequest());
  app = createApp({ db });
  await withTransaction(db, (tx) => loadReferenceDataset(tx, dataset));
  await sql`ANALYZE`.execute(owner.db);
  await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
  cashier = await signIn(app, 'cashier');
}, 120_000);

afterAll(async () => {
  await resetBusinessData(owner);
  await database.close();
  await owner.close();
});

/** What people type at the counter: parts of names, generics with a strength, codes, scans, Amharic. */
function queries(): string[] {
  const list: string[] = [];
  for (let i = 0; i < 40; i += 1) {
    const p = dataset.products[(i * 373) % PRODUCTS];
    if (!p) continue;
    list.push(p.brandName.slice(0, 3));
    list.push(p.brandName.slice(0, 5).toLowerCase());
    list.push(`${p.inn.split(' ')[0]?.slice(0, 5)} ${p.strengthValue}`);
    list.push(p.internalCode);
    list.push(datasetBarcode((i * 373) % PRODUCTS || 1, 1));
  }
  list.push('ሀኪ', 'ሰላ', 'ፋማ', 'paracetamol 500', 'amox', 'x', 'no such medicine');
  return list;
}

describe('product search performance (reference dataset)', () => {
  it(`answers within ${P95_LIMIT_MS} ms at p95 on ${PRODUCTS} products`, async () => {
    const all = queries();
    // Warm up connections and caches, as a running server is.
    for (const q of all.slice(0, 10)) await as(app, cashier, 'get', `/products?search=${encodeURIComponent(q)}`);

    const times: number[] = [];
    for (const q of all) {
      const started = performance.now();
      const res = await as(app, cashier, 'get', `/products?search=${encodeURIComponent(q)}`);
      times.push(performance.now() - started);
      expect(res.status).toBe(200);
    }
    times.sort((a, b) => a - b);
    const at = (share: number) => times[Math.min(times.length - 1, Math.ceil(share * times.length) - 1)] as number;
    console.log(
      `product search on ${PRODUCTS} products, ${times.length} queries: p50 ${at(0.5).toFixed(1)} ms, p95 ${at(0.95).toFixed(1)} ms, max ${at(1).toFixed(1)} ms`,
    );
    expect(at(0.95)).toBeLessThanOrEqual(P95_LIMIT_MS);
  });

  it('finds the product of a scanned barcode first', async () => {
    const res = await as(app, cashier, 'get', `/products?search=${datasetBarcode(1234, 1)}`);
    expect(res.body.products[0].internalCode).toBe('RD-001234');
    expect(res.body.exactMatch).toMatchObject({ by: 'barcode' });
  });
});
