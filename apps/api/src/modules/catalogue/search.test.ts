import { homophoneTranslation, searchKey } from '@pms/shared';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { openTestDatabases, pgErrorCode, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { setupInstallation } from '../organization/organization.service.js';

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let manager: Signed;
let cashier: Signed;
let categoryId: string;
let amoxicillinId: string;

beforeEach(async () => {
  await resetBusinessData(owner);
  const {
    branch: { id: branchId },
  } = await setupInstallation(db, setupRequest());
  app = createApp({ db });
  await addStaff(db, 'catalogue', { branchIds: [branchId], permissions: ['catalog.manage'] });
  manager = await signIn(app, 'catalogue');
  await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
  cashier = await signIn(app, 'cashier');
  categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  amoxicillinId = (await as(app, manager, 'post', '/generics').send({ innName: 'Amoxicillin' })).body.id;
});

const addProduct = async (body: Record<string, unknown>) =>
  (await as(app, manager, 'post', '/products').send({ categoryId, productClass: 'otc', ...body })).body as {
    id: string;
    internalCode: string;
  };

const search = async (text: string) => {
  const res = await as(app, cashier, 'get', `/products?search=${encodeURIComponent(text)}`);
  expect(res.status).toBe(200);
  return res.body as {
    products: { brandName: string }[];
    total: number;
    exactMatch: { productId: string; unitId: string | null; by: string } | null;
  };
};
const brands = async (text: string) => (await search(text)).products.map((p) => p.brandName);

describe('product search', () => {
  it('finds every word in part of the brand, generic, code, EFDA number or strength', async () => {
    await addProduct({ brandName: 'Amoxil', genericId: amoxicillinId, strengthValue: '500', strengthUnit: 'mg' });
    await addProduct({ brandName: 'Amoxil', genericId: amoxicillinId, strengthValue: '250', strengthUnit: 'mg' });
    await addProduct({ brandName: 'Panadol', strengthValue: '500', strengthUnit: 'mg', efdaRegNo: 'EFDA/07/123' });

    expect(await brands('amox')).toEqual(['Amoxil', 'Amoxil']);
    expect(await brands('AMOXI 500')).toEqual(['Amoxil']);
    expect(await brands('500mg')).toEqual(['Amoxil', 'Panadol']);
    expect(await brands('cillin')).toEqual(['Amoxil', 'Amoxil']);
    expect(await brands('07/123')).toEqual(['Panadol']);
    expect(await brands('p00000')).toHaveLength(3);
    expect(await brands('amox paracetamol')).toEqual([]);
    // LIKE wildcards are only text.
    expect(await brands('%')).toEqual([]);
    expect(await brands('a_o')).toEqual([]);
  });

  it('puts names starting with the first word before names that only contain it', async () => {
    await addProduct({ brandName: 'Co-Amoxiclav' });
    await addProduct({ brandName: 'Amoxil' });
    expect(await brands('amox')).toEqual(['Amoxil', 'Co-Amoxiclav']);
  });

  it('finds a product by a whole barcode or internal code, first, and names it as the exact match', async () => {
    const amoxil = await addProduct({ brandName: 'Amoxil' });
    const other = await addProduct({ brandName: 'Zinc', internalCode: 'ZN-4006381333931' });
    const strip = (
      await as(app, manager, 'post', `/products/${amoxil.id}/units`).send({ nameEn: 'Capsule', factor: 1 })
    ).body;
    await as(app, manager, 'post', `/products/${amoxil.id}/units/${strip.id}/barcodes`).send({
      barcode: '4006381333931',
    });

    const byBarcode = await search('4006381333931');
    expect(byBarcode.products.map((p) => p.brandName)).toEqual(['Amoxil', 'Zinc']);
    expect(byBarcode.exactMatch).toEqual({ productId: amoxil.id, unitId: strip.id, by: 'barcode' });
    expect((await search(' zn-4006381333931 ')).exactMatch).toEqual({
      productId: other.id,
      unitId: null,
      by: 'code',
    });
    expect((await search('4006381333')).exactMatch).toBeNull();
  });

  it('writes the Ethiopic homophones alike, in the product and in the query', async () => {
    await addProduct({ brandName: 'ሐኪም ፀሐይ' });
    await addProduct({ brandName: 'ሰላም' });
    expect(await brands('ሀኪም')).toEqual(['ሐኪም ፀሐይ']);
    expect(await brands('ጸሀ')).toEqual(['ሐኪም ፀሐይ']);
    expect(await brands('ሠላ')).toEqual(['ሰላም']);
  });

  it('follows changes to the product and to its generic', async () => {
    const product = await addProduct({ brandName: 'Amoxil', genericId: amoxicillinId });
    await as(app, manager, 'patch', `/products/${product.id}`).send({ brandName: 'Moxatag' });
    expect(await brands('amoxil')).toEqual([]);
    expect(await brands('moxat')).toEqual(['Moxatag']);
    await as(app, manager, 'patch', `/generics/${amoxicillinId}`).send({ innName: 'Amoxicillin trihydrate' });
    expect(await brands('trihydr')).toEqual(['Moxatag']);
  });
});

describe('migration 0010', () => {
  it('keys text in the database as the shared searchKey does', async () => {
    const { from } = homophoneTranslation();
    for (const text of [from, '  Amoxil   500MG ', 'Café', 'ሐኪም ፀሐይ ሠ ዐ', 'Ⅻ ÄÖ']) {
      const row = await sql<{ key: string }>`SELECT pms_search_key(${text}) AS key`.execute(db);
      expect(row.rows[0]?.key).toBe(searchKey(text));
    }
  });

  it('keeps the search index out of the API user’s hands', async () => {
    const product = await addProduct({ brandName: 'Amoxil' });
    expect(
      await pgErrorCode(
        db.updateTable('product_search').set({ search_text: 'x' }).where('product_id', '=', product.id).execute(),
      ),
    ).toBe('42501');
    expect(await pgErrorCode(db.deleteFrom('product_search').execute())).toBe('42501');
  });
});
