import type { ProductImportRow } from '@pms/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { FORM_CODES, generateReferenceDataset } from '../../db/referenceDataset.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { setupInstallation } from '../organization/organization.service.js';

/**
 * M1 (#42): a pharmacy's list of 10,000 products is checked and imported in under a minute, measured end to end
 * through the API as the import screen calls it: the dry run, then the import.
 */
const LIMIT_MS = 60_000;
const PRODUCTS = 10_000;
const MANUFACTURERS = ['Cadila Pharmaceuticals', 'Addis Pharmaceutical Factory', 'East African Pharmaceuticals'];

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
let app: ReturnType<typeof createApp>;
let manager: Signed;

beforeAll(async () => {
  await resetBusinessData(owner);
  const {
    branch: { id: branchId },
  } = await setupInstallation(db, setupRequest());
  app = createApp({ db });
  await addStaff(db, 'catalogue', { branchIds: [branchId], permissions: ['catalog.manage'] });
  manager = await signIn(app, 'catalogue');
});

afterAll(async () => {
  await resetBusinessData(owner);
  await database.close();
  await owner.close();
});

/** The reference dataset as a file would hold it: half the rows with their own code, half without. */
function rows(): ProductImportRow[] {
  const dataset = generateReferenceDataset({ products: PRODUCTS, seed: 42 });
  const atc = new Map(dataset.generics.map((generic) => [generic.innName, generic.atcCode]));
  return dataset.products.map((product, i) => ({
    row: i + 2,
    internal_code: i % 2 === 0 ? product.internalCode : undefined,
    brand_name: product.brandName,
    generic: product.inn,
    atc_code: atc.get(product.inn),
    strength: `${product.strengthValue} ${product.strengthUnit}`,
    dosage_form: FORM_CODES[product.form],
    category: 'Medicine',
    manufacturer: MANUFACTURERS[i % MANUFACTURERS.length],
    country: 'ET',
    product_class: product.productClass,
    tax_category: 'exempt',
  }));
}

describe('product import performance (reference dataset)', () => {
  it(`checks and imports ${PRODUCTS} products in under ${LIMIT_MS / 1000} s`, async () => {
    const file = rows();
    const started = performance.now();
    const check = await as(app, manager, 'post', '/imports/products/check').send({ rows: file });
    const checked = performance.now();
    expect(check.status, JSON.stringify(check.body).slice(0, 500)).toBe(200);
    expect(check.body.rowsWithErrors).toBe(0);

    const result = await as(app, manager, 'post', '/imports/products').send({
      rows: file,
      create: check.body.toCreate,
    });
    const imported = performance.now();
    expect(result.status, JSON.stringify(result.body).slice(0, 500)).toBe(201);
    expect(result.body).toEqual({
      imported: PRODUCTS,
      createdGenerics: check.body.toCreate.generics.length,
      createdManufacturers: MANUFACTURERS.length,
    });
    const total = imported - started;
    console.log(
      `Import of ${PRODUCTS} products: dry run ${(checked - started).toFixed(0)} ms, import ${(imported - checked).toFixed(0)} ms, total ${total.toFixed(0)} ms (limit ${LIMIT_MS} ms)`,
    );
    expect(total).toBeLessThan(LIMIT_MS);
    const stored = await db.selectFrom('product_search').select(db.fn.countAll().as('n')).executeTakeFirstOrThrow();
    expect(Number(stored.n)).toBe(PRODUCTS);
  }, 120_000);
});
