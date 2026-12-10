import { Money } from '@pms/shared';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app.js';
import { openTestDatabases, pgErrorCode, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { setupInstallation } from '../organization/organization.service.js';
import { writeSetting } from '../settings/settings.service.js';

// These tests give pricing a cost through its one cost port; priceReviews.test.ts reads real received lots.
const cost = vi.hoisted(() => ({ base: null as string | null }));
vi.mock('./costs.js', () => ({
  latestBaseUnitCost: async () => (cost.base === null ? null : Money.of(cost.base)),
  latestCosts: async () => new Map(),
}));

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let pricer: Signed;
let catalogue: Signed;
let cashier: Signed;
let branchId: string;
let medicineId: string;
let productId: string;
let units: { tablet: { id: string }; strip: { id: string }; box: { id: string } };
let mark: string;

beforeEach(async () => {
  cost.base = null;
  await resetBusinessData(owner);
  ({
    branch: { id: branchId },
  } = await setupInstallation(db, setupRequest()));
  app = createApp({ db });
  await addStaff(db, 'pricer', { branchIds: [branchId], permissions: ['catalog.manage', 'prices.change'] });
  pricer = await signIn(app, 'pricer');
  await addStaff(db, 'catalogue', { branchIds: [branchId], roles: ['inventory_manager'] });
  catalogue = await signIn(app, 'catalogue');
  await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
  cashier = await signIn(app, 'cashier');
  medicineId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  productId = (
    await as(app, pricer, 'post', '/products').send({
      brandName: 'Panadol',
      categoryId: medicineId,
      productClass: 'otc',
    })
  ).body.id;
  const add = async (body: Record<string, unknown>) =>
    (await as(app, pricer, 'post', `/products/${productId}/units`).send(body)).body as { id: string };
  units = {
    tablet: await add({ nameEn: 'Tablet', factor: 1 }),
    strip: await add({ nameEn: 'Strip', factor: 10 }),
    box: await add({ nameEn: 'Box', factor: 100, isSellable: false }),
  };
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

const recorded = () =>
  db
    .selectFrom('audit_event')
    .select(['action', 'entity_type', 'entity_id', 'data'])
    .where('seq', '>', mark)
    .orderBy('seq')
    .execute();

const setPrice = (unitId: string, body: Record<string, unknown>, who = pricer) =>
  as(app, who, 'post', `/products/${productId}/units/${unitId}/prices`).send(body);
const prices = async () => (await as(app, cashier, 'get', `/products/${productId}/prices`)).body;

/** A business date in Addis Ababa, days from today. */
async function dayFromToday(days: number): Promise<string> {
  const row = await sql<{ day: string }>`
    SELECT to_char((now() AT TIME ZONE 'Africa/Addis_Ababa')::date + ${days}::int, 'YYYY-MM-DD') AS day`.execute(db);
  return (row.rows[0] as { day: string }).day;
}

describe('migration 0009', () => {
  it('keeps prices as history: no deleting, no changing, no backdating', async () => {
    const { body } = await setPrice(units.strip.id, { price: '45' });
    const id = body.price.id as string;
    expect(await pgErrorCode(db.deleteFrom('product_price').execute())).toBe('42501');
    expect(await pgErrorCode(db.updateTable('product_price').set({ price: '1' }).where('id', '=', id).execute())).toBe(
      '23514',
    );
    expect(
      await pgErrorCode(
        db
          .insertInto('product_price')
          .values({ product_unit_id: units.strip.id, price: '1', effective_from: sql`now() - interval '1 day'` })
          .execute(),
      ),
    ).toBe('23514');
    expect(await pgErrorCode(db.deleteFrom('stock_level').execute())).toBe('42501');
  });
});

describe('selling prices', () => {
  it('keeps every price: the newest that has started is the current one', async () => {
    const first = await setPrice(units.strip.id, { price: '45' });
    expect(first.status).toBe(201);
    expect(first.body.price).toMatchObject({ price: '45.00', status: 'current', setBy: expect.any(String) });
    expect(first.body.markup).toEqual({ status: 'no_cap' });
    await setPrice(units.strip.id, { price: '47.50' });
    await setPrice(units.tablet.id, { price: '5' });

    const list = await prices();
    expect(list.markupCapPercent).toBeNull();
    expect(
      list.prices.map((p: { unitId: string; price: string; status: string }) => [p.unitId, p.price, p.status]),
    ).toEqual([
      [units.tablet.id, '5.00', 'current'],
      [units.strip.id, '47.50', 'current'],
      [units.strip.id, '45.00', 'past'],
    ]);
    expect((await recorded()).map((e) => [e.action, e.entity_type, e.entity_id])).toEqual([
      ['price.set', 'product_unit', units.strip.id],
      ['price.set', 'product_unit', units.strip.id],
      ['price.set', 'product_unit', units.tablet.id],
    ]);
  });

  it('schedules a price from a later business date, at the start of that day in Addis Ababa', async () => {
    const tomorrow = await dayFromToday(1);
    const { body } = await setPrice(units.strip.id, { price: '50', effectiveFrom: tomorrow });
    expect(body.price.status).toBe('scheduled');
    expect(new Date(body.price.effectiveFrom).toISOString()).toBe(new Date(`${tomorrow}T00:00:00+03:00`).toISOString());
    // Today is "at once".
    const today = await setPrice(units.strip.id, { price: '45', effectiveFrom: await dayFromToday(0) });
    expect(today.body.price.status).toBe('current');

    const again = await setPrice(units.strip.id, { price: '51', effectiveFrom: tomorrow });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'ALREADY_EXISTS', details: { field: 'effectiveFrom' } });

    const past = await setPrice(units.strip.id, { price: '40', effectiveFrom: await dayFromToday(-1) });
    expect(past.status).toBe(400);
    expect(past.body.error.details.issues[0].path).toEqual(['body', 'effectiveFrom']);
  });

  it('cancels a scheduled price, never one that has started', async () => {
    const current = (await setPrice(units.strip.id, { price: '45' })).body.price.id;
    const scheduled = (await setPrice(units.strip.id, { price: '50', effectiveFrom: await dayFromToday(3) })).body.price
      .id;
    const cancel = (id: string, who = pricer) => as(app, who, 'post', `/products/${productId}/prices/${id}/cancel`);

    expect((await cancel(scheduled, catalogue)).status).toBe(403);
    const done = await cancel(scheduled);
    expect(done.status).toBe(200);
    expect(done.body.prices.find((p: { id: string }) => p.id === scheduled)).toMatchObject({
      status: 'cancelled',
      cancelledBy: expect.any(String),
    });
    expect((await cancel(scheduled)).body.error.code).toBe('PRICE_IN_FORCE');
    expect((await cancel(current)).body.error.code).toBe('PRICE_IN_FORCE');
    // Once cancelled, the day is free again.
    expect((await setPrice(units.strip.id, { price: '49', effectiveFrom: await dayFromToday(3) })).status).toBe(201);
    expect((await recorded()).map((e) => e.action)).toContain('price.cancelled');
  });

  it('prices only active, sellable units of the product, and only with prices.change', async () => {
    expect((await setPrice(units.box.id, { price: '400' })).body.error.code).toBe('UNIT_NOT_SELLABLE');
    const other = (
      await as(app, pricer, 'post', '/products').send({
        brandName: 'Other',
        categoryId: medicineId,
        productClass: 'otc',
      })
    ).body.id;
    expect(
      (await as(app, pricer, 'post', `/products/${other}/units/${units.strip.id}/prices`).send({ price: '1' })).status,
    ).toBe(404);
    expect((await setPrice(units.strip.id, { price: '45' }, catalogue)).status).toBe(403);
    expect((await setPrice(units.strip.id, { price: '45' }, cashier)).status).toBe(403);
    expect((await setPrice(units.strip.id, { price: '0' })).status).toBe(400);
    expect((await as(app, cashier, 'get', `/products/${units.strip.id}/prices`)).status).toBe(404);
  });
});

describe('markup caps (R11)', () => {
  const setCap = (maxMarkupPercent: string | null, who = pricer) =>
    as(app, who, 'put', `/markup-caps/${medicineId}`).send({ maxMarkupPercent });

  it('lists every category, sets and removes a cap, audited', async () => {
    expect((await as(app, cashier, 'get', '/markup-caps')).status).toBe(403);
    const set = await setCap('25');
    expect(set.body).toMatchObject({ code: 'medicine', maxMarkupPercent: '25.00' });
    const list = await as(app, pricer, 'get', '/markup-caps');
    expect(list.body.mode).toBe('warn');
    expect(list.body.caps.find((c: { code: string }) => c.code === 'medicine').maxMarkupPercent).toBe('25.00');
    expect(list.body.caps.find((c: { code: string }) => c.code === 'cosmetic').maxMarkupPercent).toBeNull();
    expect((await prices()).markupCapPercent).toBe('25.00');
    expect((await setCap(null)).body.maxMarkupPercent).toBeNull();
    expect((await setCap('5', catalogue)).status).toBe(403);
    expect((await as(app, pricer, 'put', `/markup-caps/${productId}`).send({ maxMarkupPercent: '5' })).status).toBe(
      404,
    );
    expect((await recorded()).map((e) => [e.action, (e.data as { before: unknown; after: unknown }).after])).toEqual([
      ['markup_cap.changed', '25.00'],
      ['markup_cap.changed', null],
    ]);
  });

  it('says the cap is not checked while no cost is known', async () => {
    await setCap('25');
    expect((await setPrice(units.strip.id, { price: '45' })).body.markup).toEqual({
      status: 'no_cost',
      capPercent: '25.00',
    });
  });

  it('warns, or refuses as the setting says, a price above the cap over the cost of all its base units', async () => {
    await setCap('25');
    cost.base = '4';
    const within = await setPrice(units.strip.id, { price: '50' });
    expect(within.body.markup).toMatchObject({ status: 'within_cap', markupPercent: '25.00', maxPrice: '50.00' });
    const above = await setPrice(units.strip.id, { price: '55' });
    expect(above.status).toBe(201);
    expect(above.body.markup).toMatchObject({ status: 'above_cap', markupPercent: '37.50' });

    await writeSetting(db, {
      key: 'pricing.markup_cap_mode',
      value: 'block',
      branchId: null,
      actor: { userId: null, branchId: null, ip: null },
    });
    const refused = await setPrice(units.strip.id, { price: '55' });
    expect(refused.status).toBe(422);
    expect(refused.body.error).toMatchObject({ code: 'MARKUP_ABOVE_CAP', details: { maxPrice: '50.00' } });
    expect((await setPrice(units.tablet.id, { price: '5' })).status).toBe(201);
  });
});

describe('stock levels', () => {
  const path = () => `/products/${productId}/stock-level`;

  it('are set per branch in base units, by catalogue managers, and read by everyone', async () => {
    expect((await as(app, cashier, 'get', path())).body).toEqual({ branchId, level: null });
    const set = await as(app, catalogue, 'put', path()).send({ minStock: 20, reorderLevel: 50, reorderQty: 200 });
    expect(set.status).toBe(200);
    expect((await as(app, cashier, 'get', path())).body).toEqual({
      branchId,
      level: { minStock: 20, reorderLevel: 50, reorderQty: 200 },
    });
    await as(app, catalogue, 'put', path()).send({ minStock: 10, reorderLevel: 10 });
    expect((await as(app, cashier, 'get', path())).body.level).toEqual({
      minStock: 10,
      reorderLevel: 10,
      reorderQty: null,
    });

    expect((await as(app, catalogue, 'put', path()).send({ minStock: 60, reorderLevel: 50 })).status).toBe(400);
    expect((await as(app, cashier, 'put', path()).send({ minStock: 1, reorderLevel: 2 })).status).toBe(403);
    expect((await as(app, cashier, 'get', `/products/${branchId}/stock-level`)).status).toBe(404);
    const events = await recorded();
    expect(events.map((e) => e.action)).toEqual(['stock_level.changed', 'stock_level.changed']);
    expect(events[1]?.data).toMatchObject({
      branchId,
      before: { minStock: 20, reorderLevel: 50, reorderQty: 200 },
      after: { minStock: 10, reorderLevel: 10, reorderQty: null },
    });
  });
});
