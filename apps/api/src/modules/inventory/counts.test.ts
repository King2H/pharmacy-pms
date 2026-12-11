import { businessDate } from '@pms/shared';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import { openTestDatabases, pgErrorCode, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { setupInstallation } from '../organization/organization.service.js';
import { postMovements, receiveStock, reconcileLedger } from './ledger.service.js';

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let branchId: string;
let locations: Record<'sellable' | 'store' | 'quarantine', string>;
let manager: Signed;
let pharmacist: Signed;
let ownerUser: Signed;
let reviewer: Signed;
let cashier: Signed;
let ownerId: string;
let medicineId: string;
let productId: string;
let otherProductId: string;
let units: { capsule: string; box: string };
let mark: string;

const today = () => businessDate(new Date());
const year = () => today().slice(0, 4);

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  branchId = setup.branch.id;
  locations = Object.fromEntries(setup.locations.map((l) => [l.kind, l.id])) as typeof locations;
  app = createApp({ db });
  await addStaff(db, 'manager', { branchIds: [branchId], roles: ['inventory_manager'] });
  manager = await signIn(app, 'manager');
  await addStaff(db, 'pharmacist', { branchIds: [branchId], roles: ['pharmacist'] });
  pharmacist = await signIn(app, 'pharmacist');
  ownerId = await addStaff(db, 'owner', { branchIds: [branchId], roles: ['owner'] });
  ownerUser = await signIn(app, 'owner');
  // Reviews counts, but sees no costs.
  await addStaff(db, 'reviewer', { branchIds: [branchId], permissions: ['inventory.adjust_approve'] });
  reviewer = await signIn(app, 'reviewer');
  await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
  cashier = await signIn(app, 'cashier');
  medicineId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  const product = async (brandName: string) =>
    (await as(app, manager, 'post', '/products').send({ brandName, categoryId: medicineId, productClass: 'rx' })).body
      .id as string;
  productId = await product('Amoxil 500');
  otherProductId = await product('Panadol 500');
  const add = async (body: Record<string, unknown>) =>
    ((await as(app, manager, 'post', `/products/${productId}/units`).send(body)).body as { id: string }).id;
  units = { capsule: await add({ nameEn: 'Capsule', factor: 1 }), box: await add({ nameEn: 'Box', factor: 100 }) };
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

/** A lot of `quantity` base units received at a location, at 2.50 each. */
const receive = async (quantity: number, locationId = locations.store, batchNo = 'L1', product = productId) =>
  (
    await withTransaction(db, (tx) =>
      receiveStock(tx, {
        branchId,
        businessDate: today(),
        docType: 'GRN',
        docId: '00000000-0000-7000-8000-000000000001',
        source: 'receipt',
        movementType: 'receipt',
        userId: ownerId,
        lines: [
          {
            productId: product,
            batchNo,
            expiry: { date: '2030-12-31', precision: 'day' },
            mfgDate: null,
            locationId,
            baseQuantity: quantity,
            unitCost: '2.5000',
          },
        ],
      }),
    )
  )[0] as string;

/** Stock that leaves while a count is under way (a sale, say). */
const sell = (lotId: string, quantity: number, locationId = locations.store) =>
  withTransaction(db, (tx) =>
    postMovements(
      tx,
      [
        {
          branchId,
          lotId,
          locationId,
          qtyDelta: -quantity,
          movementType: 'adjustment',
          unitCost: '2.5000',
          docType: 'ADJ',
          docId: '00000000-0000-7000-8000-000000000002',
          docLineId: null,
          businessDate: today(),
        },
      ],
      ownerId,
    ),
  );

const balance = async (lotId: string, locationId = locations.store) =>
  (
    await db
      .selectFrom('stock_balance')
      .select('qty_on_hand')
      .where('lot_id', '=', lotId)
      .where('location_id', '=', locationId)
      .executeTakeFirst()
  )?.qty_on_hand ?? 0;

const start = (body: Record<string, unknown> = {}, who = manager) => as(app, who, 'post', '/stock-counts').send(body);
const record = (id: string, lines: Record<string, unknown>[], who = manager) =>
  as(app, who, 'put', `/stock-counts/${id}/lines`).send({ lines });
const entry = (lotId: string, quantity: number, overrides: Record<string, unknown> = {}) => ({
  lotId,
  locationId: locations.store,
  productUnitId: units.capsule,
  quantity,
  ...overrides,
});
const act = (id: string, action: string, who = ownerUser, body: Record<string, unknown> = {}) =>
  as(app, who, 'post', `/stock-counts/${id}/${action}`).send(body);
const linesOf = (id: string, who = ownerUser, query = '') => as(app, who, 'get', `/stock-counts/${id}/lines${query}`);

const auditOf = (action: string) =>
  db
    .selectFrom('audit_event')
    .select(['user_id', 'entity_id', 'data'])
    .where('seq', '>', mark)
    .where('action', '=', action)
    .orderBy('seq')
    .execute();

describe('stock counts', () => {
  it('counts blind, then posts the variances at lot cost, reviewed by someone who did not count', async () => {
    const lotA = await receive(500);
    const lotB = await receive(40, locations.sellable, 'L2');
    const created = await start({ note: 'Year-end count' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body).toMatchObject({
      number: `B01-CNT-${year()}-000001`,
      status: 'open',
      kind: 'full',
      location: null,
      category: null,
      products: 0,
      lines: 2,
      counted: 0,
      note: 'Year-end count',
      createdBy: 'manager Bekele',
      counters: [],
      review: null,
    });
    const id = created.body.id as string;

    // Blind: nobody sees what the ledger holds while it is counted, not even the owner.
    const blind = await linesOf(id);
    expect(blind.body.total).toBe(2);
    expect(blind.body.lines[0]).toMatchObject({
      product: { brandName: 'Amoxil 500' },
      countedQty: null,
      expectedQty: null,
      variance: null,
      unitCost: null,
    });
    expect((await linesOf(id, ownerUser, '?show=variance')).status).toBe(400);

    // 4 boxes and 98 capsules = 498 of 500; 40 of 40.
    const counted = await record(id, [entry(lotA, 4, { productUnitId: units.box })]);
    expect(counted.status, JSON.stringify(counted.body)).toBe(200);
    expect(counted.body).toMatchObject({ counted: 1, counters: ['manager Bekele'] });
    await record(id, [entry(lotA, 498)]); // counted again: the last count stands
    await record(id, [entry(lotB, 40, { locationId: locations.sellable })], pharmacist);
    expect((await linesOf(id, manager, '?show=uncounted')).body.total).toBe(0);

    const submitted = await act(id, 'submit', manager);
    expect(submitted.status, JSON.stringify(submitted.body)).toBe(200);
    expect(submitted.body).toMatchObject({ status: 'submitted', submitted: { name: 'manager Bekele' } });
    // Reviewers now see the ledger, with costs only for costs.view.
    const review = await act(id, 'post', manager);
    expect(review.status).toBe(403); // inventory.adjust_approve
    const variances = await linesOf(id, reviewer, '?show=variance');
    expect(variances.body).toMatchObject({
      total: 1,
      lines: [{ lot: { id: lotA }, countedQty: 498, expectedQty: 500, variance: -2, unitCost: null }],
    });
    const seen = await as(app, ownerUser, 'get', `/stock-counts/${id}`);
    expect(seen.body.review).toEqual({
      variances: 1,
      unitsIn: 0,
      unitsOut: 2,
      valueIn: '0.0000',
      valueOut: '5.0000',
    });
    expect((await as(app, reviewer, 'get', `/stock-counts/${id}`)).body.review).toMatchObject({ valueOut: null });

    const posted = await act(id, 'post', reviewer);
    expect(posted.status, JSON.stringify(posted.body)).toBe(200);
    expect(posted.body).toMatchObject({ status: 'posted', postedDate: today(), posted: { name: 'reviewer Bekele' } });
    expect(await balance(lotA)).toBe(498);
    expect(await balance(lotB, locations.sellable)).toBe(40);
    const movements = await db
      .selectFrom('stock_movement')
      .select(['movement_type', 'qty_delta', 'unit_cost', 'doc_id'])
      .where('doc_type', '=', 'CNT')
      .execute();
    expect(movements).toEqual([{ movement_type: 'count', qty_delta: -2, unit_cost: '2.5000', doc_id: id }]);
    const [event] = await auditOf('stock_count.posted');
    expect(event?.data).toMatchObject({ lines: 2, variances: 1, baseUnitsOut: 2, valueOut: '5.00', valueIn: '0.00' });
    expect(await auditOf('stock_count.counted')).toHaveLength(3);
    // The batch trace names the count.
    const batch = await db.selectFrom('lot').select('batch_id').where('id', '=', lotA).executeTakeFirstOrThrow();
    const trace = await as(app, manager, 'get', `/batches/${batch.batch_id}`);
    expect(trace.body.movements.at(-1)).toMatchObject({
      movementType: 'count',
      quantity: -2,
      document: { type: 'CNT', id, number: posted.body.number },
    });
    // A posted count never changes again.
    expect((await record(id, [entry(lotA, 1)])).body.error.code).toBe('STOCK_COUNT_STATUS');
    expect((await act(id, 'cancel', ownerUser, { reason: 'x' })).body.error.code).toBe('STOCK_COUNT_STATUS');
    expect(await reconcileLedger(db)).toEqual([]);
  });

  it('reconciles with what moved since a line was counted, since selling goes on', async () => {
    const lotId = await receive(100);
    const id = (await start()).body.id as string;
    await record(id, [entry(lotId, 95)]); // 5 missing
    await sell(lotId, 30); // sold after it was counted
    await act(id, 'submit', manager);
    expect((await linesOf(id, reviewer)).body.lines[0]).toMatchObject({
      countedQty: 95,
      expectedQty: 100,
      variance: -5,
    });
    expect((await act(id, 'post', reviewer)).status).toBe(200);
    expect(await balance(lotId)).toBe(65);
    expect(await reconcileLedger(db)).toEqual([]);
  });

  it('sends a count back for a recount when more left since it was counted than it found', async () => {
    const lotId = await receive(10);
    const id = (await start()).body.id as string;
    await record(id, [entry(lotId, 2)]);
    await sell(lotId, 9);
    await act(id, 'submit', manager);
    const refused = await act(id, 'post', reviewer);
    expect(refused.status).toBe(422);
    expect(refused.body.error).toMatchObject({
      code: 'STOCK_COUNT_NOT_VALID',
      details: { issues: [{ message: 'More left since it was counted than the count found: count it again' }] },
    });
    expect(await balance(lotId)).toBe(1);
    expect((await act(id, 'reopen', manager, { reason: 'Recount' })).status).toBe(403);
    const reopened = await act(id, 'reopen', reviewer, { reason: 'Recount the shelf' });
    expect(reopened.body).toMatchObject({ status: 'open', reopenReason: 'Recount the shelf', submitted: null });
    await record(id, [entry(lotId, 1)]);
    await act(id, 'submit', manager);
    expect((await act(id, 'post', reviewer)).body.review).toMatchObject({ variances: 0 });
    expect(await balance(lotId)).toBe(1);
    expect(await auditOf('stock_count.reopened')).toMatchObject([{ data: { reason: 'Recount the shelf' } }]);
  });

  it('refuses a reviewer who started or counted the count', async () => {
    const lotId = await receive(10);
    const id = (await start({}, ownerUser)).body.id as string;
    expect((await record(id, [entry(lotId, 10)], reviewer)).status).toBe(403); // inventory.adjust counts
    await record(id, [entry(lotId, 10)], manager);
    await act(id, 'submit', manager);
    const refused = await act(id, 'post', ownerUser);
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('STOCK_COUNT_REVIEWER');
    expect((await act(id, 'post', reviewer)).status).toBe(200);
  });

  it('submits only when every line is counted', async () => {
    await receive(10);
    await receive(5, locations.sellable, 'L2');
    const id = (await start()).body.id as string;
    const lines = (await linesOf(id)).body.lines as { lot: { id: string }; location: { id: string } }[];
    await record(id, [entry(lines[0]?.lot.id as string, 0, { locationId: lines[0]?.location.id })]);
    const refused = await act(id, 'submit', manager);
    expect(refused.status).toBe(422);
    expect(refused.body.error).toMatchObject({
      code: 'STOCK_COUNT_NOT_VALID',
      details: { issues: [{ uncounted: 1 }] },
    });
    const empty = (await start({ productIds: [otherProductId] })).body.id as string;
    expect((await act(empty, 'submit', manager)).body.error.message).toBe('Nothing has been counted');
  });

  it('never lets two unfinished counts cover the same lot at the same location', async () => {
    await receive(10);
    await receive(10, locations.store, 'P1', otherProductId);
    const store = await start({ locationId: locations.store, productIds: [productId] });
    expect(store.body).toMatchObject({ kind: 'cycle', products: 1, chosenProducts: [{ brandName: 'Amoxil 500' }] });
    const overlap = await start({ categoryId: medicineId });
    expect(overlap.status).toBe(409);
    expect(overlap.body.error).toMatchObject({ code: 'STOCK_COUNT_OVERLAP', details: { number: store.body.number } });
    // Another product does not overlap; numbers are not used up by a refused count.
    const other = await start({ productIds: [otherProductId] });
    expect(other.body).toMatchObject({ number: `B01-CNT-${year()}-000002`, lines: 1 });
    // Once it is cancelled, its lots are free again.
    const cancelled = await act(store.body.id, 'cancel', manager, { reason: 'Started by mistake' });
    expect(cancelled.body).toMatchObject({ status: 'cancelled', cancelReason: 'Started by mistake' });
    expect((await start({ productIds: [productId] })).status).toBe(201);
  });

  it('adds lots found in scope where the ledger has none, and refuses what is out of scope', async () => {
    const lotId = await receive(10, locations.store);
    const otherLot = await receive(10, locations.store, 'P1', otherProductId);
    const id = (await start({ locationId: locations.sellable })).body.id as string;
    expect((await as(app, manager, 'get', `/stock-counts/${id}`)).body.lines).toBe(0);
    // Found on the sales floor: 3 capsules of a lot the ledger holds only in the store.
    const found = await record(id, [entry(lotId, 3, { locationId: locations.sellable })]);
    expect(found.body).toMatchObject({ lines: 1, counted: 1 });
    const outOfScope = await record(id, [entry(lotId, 3)]);
    expect(outOfScope.status).toBe(400);
    expect(outOfScope.body.error.details.issues[0].path).toEqual(['body', 'lines', 0, 'lotId']);
    const wrongUnit = await record(id, [entry(otherLot, 3, { locationId: locations.sellable })]);
    expect(wrongUnit.body.error.details.issues[0].path).toEqual(['body', 'lines', 0, 'productUnitId']);
    await act(id, 'submit', manager);
    await act(id, 'post', reviewer);
    expect(await balance(lotId, locations.sellable)).toBe(3);
    expect(await balance(lotId)).toBe(10);
    expect(await reconcileLedger(db)).toEqual([]);
  });

  it('leaves cancelling a count under review to a reviewer', async () => {
    const lotId = await receive(10);
    const id = (await start()).body.id as string;
    await record(id, [entry(lotId, 4)]);
    await act(id, 'submit', manager);
    const refused = await act(id, 'cancel', manager, { reason: 'Never mind' });
    expect(refused.status).toBe(403);
    expect(refused.body.error.code).toBe('FORBIDDEN');
    expect((await act(id, 'cancel', reviewer, { reason: 'Wrong shelf counted' })).body.status).toBe('cancelled');
    expect(await balance(lotId)).toBe(10);
    expect(await auditOf('stock_count.cancelled')).toMatchObject([{ data: { status: 'submitted' } }]);
  });

  it('checks the scope and who may see counts', async () => {
    const unknown = '00000000-0000-7000-8000-00000000abcd';
    expect((await start({ productIds: [unknown] })).body.error.details.issues[0].path).toEqual([
      'body',
      'productIds',
      0,
    ]);
    expect((await start({ categoryId: unknown })).status).toBe(400);
    expect((await start({ locationId: unknown })).status).toBe(400);
    expect((await as(app, cashier, 'get', '/stock-counts')).status).toBe(403);
    expect((await start({}, cashier)).status).toBe(403);
    expect((await as(app, manager, 'get', `/stock-counts/${unknown}`)).status).toBe(404);
    await start();
    const list = await as(app, pharmacist, 'get', '/stock-counts?status=open');
    expect(list.body).toMatchObject({ total: 1, counts: [{ status: 'open', kind: 'full' }] });
    expect((await as(app, pharmacist, 'get', '/stock-counts?status=posted')).body.total).toBe(0);
  });

  it('keeps a finished count as it was, in the database too', async () => {
    const lotId = await receive(10);
    const id = (await start()).body.id as string;
    await record(id, [entry(lotId, 9)]);
    await act(id, 'submit', manager);
    await act(id, 'post', reviewer);
    expect(
      await pgErrorCode(
        sql`UPDATE stock_count_line SET counted_qty = 10 WHERE stock_count_id = ${id}`.execute(owner.db),
      ),
    ).toBe('23001');
    expect(await pgErrorCode(sql`DELETE FROM stock_count WHERE id = ${id}`.execute(db))).toBe('42501');
  });
});
