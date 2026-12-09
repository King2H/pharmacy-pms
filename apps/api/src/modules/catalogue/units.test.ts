import { gtinCheckDigit } from '@pms/shared';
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
let managerId: string;
let cashier: Signed;
let productId: string;
let mark: string;

beforeEach(async () => {
  await resetBusinessData(owner);
  const {
    branch: { id: branchId },
  } = await setupInstallation(db, setupRequest());
  app = createApp({ db });
  managerId = await addStaff(db, 'catalogue', { branchIds: [branchId], permissions: ['catalog.manage'] });
  manager = await signIn(app, 'catalogue');
  await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
  cashier = await signIn(app, 'cashier');
  const categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  productId = (
    await as(app, manager, 'post', '/products').send({ brandName: 'Panadol', categoryId, productClass: 'otc' })
  ).body.id;
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

const recorded = () =>
  db
    .selectFrom('audit_event')
    .select(['action', 'user_id', 'entity_type', 'entity_id', 'data'])
    .where('seq', '>', mark)
    .orderBy('seq')
    .execute();

const addUnit = (body: Record<string, unknown>, product = productId) =>
  as(app, manager, 'post', `/products/${product}/units`).send(body);

/** Tablet (1), Strip (10), Box (100). */
async function standardUnits() {
  const tablet = (await addUnit({ nameEn: 'Tablet', nameAm: 'ኪኒን', factor: 1, isPurchasable: false })).body;
  const strip = (await addUnit({ nameEn: 'Strip', factor: 10 })).body;
  const box = (await addUnit({ nameEn: 'Box', nameAm: 'ሣጥን', factor: 100, isSellable: false })).body;
  return { tablet, strip, box };
}

/** A valid EAN-13 from twelve digits. */
const ean13 = (twelve: string) => twelve + String(gtinCheckDigit(twelve));

describe('migration 0008', () => {
  it('keeps units undeletable, their factor fixed and the base unit active', async () => {
    const { tablet, strip } = await standardUnits();
    expect(await pgErrorCode(db.deleteFrom('product_unit').execute())).toBe('42501');
    expect(
      await pgErrorCode(db.updateTable('product_unit').set({ factor: 12 }).where('id', '=', strip.id).execute()),
    ).toBe('23514');
    expect(
      await pgErrorCode(db.updateTable('product_unit').set({ is_active: false }).where('id', '=', tablet.id).execute()),
    ).toBe('23514');
    expect(
      await pgErrorCode(
        db
          .insertInto('product_barcode')
          .values({ product_unit_id: strip.id, barcode: 'has space', source: 'manufacturer' })
          .execute(),
      ),
    ).toBe('23514');
  });
});

describe('units', () => {
  it('starts with the base unit, adds pack units, and lists them largest first to everyone', async () => {
    const first = await addUnit({ nameEn: 'Strip', factor: 10 });
    expect(first.status).toBe(400);
    expect(first.body.error.details.issues).toEqual([
      expect.objectContaining({ path: ['body', 'factor'], message: expect.stringContaining('base unit') }),
    ]);

    const { tablet } = await standardUnits();
    expect(tablet).toEqual({
      id: expect.any(String),
      nameEn: 'Tablet',
      nameAm: 'ኪኒን',
      factor: 1,
      isSellable: true,
      isPurchasable: false,
      isActive: true,
      barcodes: [],
    });
    const list = await as(app, cashier, 'get', `/products/${productId}/units`);
    expect(list.status).toBe(200);
    expect(list.body.map((u: { nameEn: string; factor: number }) => [u.nameEn, u.factor])).toEqual([
      ['Box', 100],
      ['Strip', 10],
      ['Tablet', 1],
    ]);
  });

  it('refuses two units of the same factor, and a unit for no such product', async () => {
    await standardUnits();
    const again = await addUnit({ nameEn: 'Blister', factor: 10 });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'ALREADY_EXISTS', details: { field: 'factor' } });
    expect((await addUnit({ nameEn: 'Tablet', factor: 1 }, crypto.randomUUID())).status).toBe(404);
    expect((await as(app, cashier, 'get', `/products/${crypto.randomUUID()}/units`)).status).toBe(404);
    expect((await addUnit({ nameEn: 'Half', factor: 0.5 })).status).toBe(400);
  });

  it('renames, changes flags and deactivates a pack unit, audited; never the base unit or the factor', async () => {
    const { tablet, box } = await standardUnits();
    const res = await as(app, manager, 'patch', `/products/${productId}/units/${box.id}`).send({
      nameEn: 'Carton',
      isSellable: true,
      isActive: false,
      factor: 50,
    });
    expect(res.body).toMatchObject({ nameEn: 'Carton', factor: 100, isSellable: true, isActive: false });
    const base = await as(app, manager, 'patch', `/products/${productId}/units/${tablet.id}`).send({ isActive: false });
    expect(base.body.error.details.issues).toEqual([
      expect.objectContaining({ path: ['body', 'isActive'], message: 'The base unit stays active' }),
    ]);
    const events = await recorded();
    expect(events.map((e) => e.action)).toEqual([
      'product_unit.created',
      'product_unit.created',
      'product_unit.created',
      'product_unit.updated',
    ]);
    expect(events[3]).toMatchObject({
      user_id: managerId,
      entity_type: 'product_unit',
      entity_id: box.id,
      data: { productId, before: { nameEn: 'Box', isActive: true }, after: { nameEn: 'Carton', isActive: false } },
    });
  });

  it("answers NOT_FOUND for another product's unit", async () => {
    const { box } = await standardUnits();
    const other = (
      await as(app, manager, 'post', '/products').send({
        brandName: 'Other',
        categoryId: (
          await db.selectFrom('product_category').select('id').where('code', '=', 'other').executeTakeFirstOrThrow()
        ).id,
        productClass: 'otc',
      })
    ).body.id;
    const res = await as(app, manager, 'patch', `/products/${other}/units/${box.id}`).send({ nameEn: 'X' });
    expect(res.status).toBe(404);
  });
});

describe('barcodes', () => {
  it('adds a scanned barcode, unique across the catalogue, and checks a GTIN check digit', async () => {
    const { strip, box } = await standardUnits();
    const code = ean13('590123412345');
    const res = await as(app, manager, 'post', `/products/${productId}/units/${box.id}/barcodes`).send({
      barcode: ` ${code} `,
    });
    expect(res.status).toBe(201);
    expect(res.body.barcodes).toEqual([{ id: expect.any(String), barcode: code, source: 'manufacturer' }]);

    const taken = await as(app, manager, 'post', `/products/${productId}/units/${strip.id}/barcodes`).send({
      barcode: code,
    });
    expect(taken.status).toBe(409);
    expect(taken.body.error).toMatchObject({ code: 'ALREADY_EXISTS', details: { field: 'barcode' } });

    const wrong = code.slice(0, -1) + String((Number(code.at(-1)) + 1) % 10);
    const misread = await as(app, manager, 'post', `/products/${productId}/units/${strip.id}/barcodes`).send({
      barcode: wrong,
    });
    expect(misread.status).toBe(400);
    expect(misread.body.error.details.issues[0].message).toContain('check digit');

    const code128 = await as(app, manager, 'post', `/products/${productId}/units/${strip.id}/barcodes`).send({
      barcode: 'PAN-STRIP-01',
    });
    expect(code128.body.barcodes.map((b: { barcode: string }) => b.barcode)).toEqual(['PAN-STRIP-01']);
  });

  it('generates internal EAN-13s in the in-store range, skipping one already typed in', async () => {
    const { tablet, strip } = await standardUnits();
    const typed = ean13('200000000001');
    await as(app, manager, 'post', `/products/${productId}/units/${tablet.id}/barcodes`).send({ barcode: typed });
    const res = await as(app, manager, 'post', `/products/${productId}/units/${strip.id}/barcodes`).send({
      generate: true,
    });
    expect(res.status).toBe(201);
    expect(res.body.barcodes).toEqual([{ id: expect.any(String), barcode: ean13('200000000002'), source: 'internal' }]);
  });

  it('removes a barcode, audited; a barcode of another unit is NOT_FOUND', async () => {
    const { strip, box } = await standardUnits();
    const added = (
      await as(app, manager, 'post', `/products/${productId}/units/${strip.id}/barcodes`).send({ generate: true })
    ).body.barcodes[0];
    const elsewhere = await as(app, manager, 'delete', `/products/${productId}/units/${box.id}/barcodes/${added.id}`);
    expect(elsewhere.status).toBe(404);
    const res = await as(app, manager, 'delete', `/products/${productId}/units/${strip.id}/barcodes/${added.id}`);
    expect(res.status).toBe(200);
    expect(res.body.barcodes).toEqual([]);
    const events = (await recorded()).filter((e) => e.action.startsWith('barcode.'));
    expect(events).toEqual([
      expect.objectContaining({
        action: 'barcode.added',
        entity_id: strip.id,
        data: expect.objectContaining({ source: 'internal' }),
      }),
      expect.objectContaining({
        action: 'barcode.removed',
        entity_id: strip.id,
        data: { productId, barcode: added.barcode, source: 'internal' },
      }),
    ]);
    // The same code can be given to another unit once removed.
    const reused = await as(app, manager, 'post', `/products/${productId}/units/${box.id}/barcodes`).send({
      barcode: added.barcode,
    });
    expect(reused.status).toBe(201);
  });

  it('is refused without catalog.manage', async () => {
    const { strip } = await standardUnits();
    const res = await as(app, cashier, 'post', `/products/${productId}/units/${strip.id}/barcodes`).send({
      generate: true,
    });
    expect(res.body.error).toMatchObject({ code: 'FORBIDDEN', details: { permission: 'catalog.manage' } });
  });
});
