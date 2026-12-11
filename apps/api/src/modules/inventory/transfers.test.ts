import { businessDate } from '@pms/shared';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import { openTestDatabases, pgErrorCode, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { setupInstallation } from '../organization/organization.service.js';
import { receiveStock, reconcileLedger } from './ledger.service.js';

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let branchId: string;
let locations: Record<'sellable' | 'store' | 'quarantine', string>;
let pharmacist: Signed;
let manager: Signed;
let auditor: Signed;
let cashier: Signed;
let managerId: string;
let productId: string;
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
  await addStaff(db, 'pharmacist', { branchIds: [branchId], roles: ['pharmacist'] });
  pharmacist = await signIn(app, 'pharmacist');
  managerId = await addStaff(db, 'manager', { branchIds: [branchId], roles: ['inventory_manager'] });
  manager = await signIn(app, 'manager');
  await addStaff(db, 'auditor', { branchIds: [branchId], permissions: ['reports.stock'] });
  auditor = await signIn(app, 'auditor');
  await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
  cashier = await signIn(app, 'cashier');
  const medicineId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  productId = (
    await as(app, manager, 'post', '/products').send({
      brandName: 'Amoxil 500',
      categoryId: medicineId,
      productClass: 'rx',
    })
  ).body.id;
  const add = async (body: Record<string, unknown>) =>
    ((await as(app, manager, 'post', `/products/${productId}/units`).send(body)).body as { id: string }).id;
  units = { capsule: await add({ nameEn: 'Capsule', factor: 1 }), box: await add({ nameEn: 'Box', factor: 100 }) };
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

/** A new lot of `quantity` capsules at a location. */
const receive = async (quantity: number, locationId = locations.store, expiry = '2030-12-31', batchNo = 'L1') =>
  (
    await withTransaction(db, (tx) =>
      receiveStock(tx, {
        branchId,
        businessDate: today(),
        docType: 'GRN',
        docId: '00000000-0000-7000-8000-000000000001',
        source: 'receipt',
        movementType: 'receipt',
        userId: managerId,
        lines: [
          {
            productId,
            batchNo,
            expiry: { date: expiry, precision: 'day' },
            mfgDate: null,
            locationId,
            baseQuantity: quantity,
            unitCost: '2.5000',
          },
        ],
      }),
    )
  )[0] as string;

const balance = async (lotId: string, locationId: string) =>
  (
    await db
      .selectFrom('stock_balance')
      .select('qty_on_hand')
      .where('lot_id', '=', lotId)
      .where('location_id', '=', locationId)
      .executeTakeFirst()
  )?.qty_on_hand ?? 0;

const body = (lotId: string, overrides: Record<string, unknown> = {}) => ({
  fromLocationId: locations.store,
  toLocationId: locations.sellable,
  lines: [{ lotId, productUnitId: units.box, quantity: 2 }],
  ...overrides,
});

const draft = (lotId: string, overrides: Record<string, unknown> = {}, who = manager) =>
  as(app, who, 'post', '/stock-transfers').send(body(lotId, overrides));

const fieldOf = (res: { body: { error: { details: { issues: { path: unknown[] }[] } } } }) =>
  res.body.error.details.issues[0]?.path;

const auditOf = (action: string) =>
  db
    .selectFrom('audit_event')
    .select(['user_id', 'entity_id', 'data'])
    .where('seq', '>', mark)
    .where('action', '=', action)
    .orderBy('seq')
    .execute();

describe('stock transfers', () => {
  it('posts a draft: the lot leaves the store and arrives at the dispensary at its own cost', async () => {
    const lotId = await receive(500);
    const created = await draft(lotId, { notes: ' to the shelf ' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.id as string;
    expect(created.body).toMatchObject({
      number: `B01-TRF-${year()}-000001`,
      status: 'draft',
      from: { id: locations.store, kind: 'store' },
      to: { id: locations.sellable, kind: 'sellable' },
      notes: 'to the shelf',
      postedDate: null,
      createdBy: expect.any(String),
      lines: [
        {
          lineNo: 1,
          lot: { id: lotId, batchNo: 'L1', expiryDate: '2030-12-31', batchStatus: 'ok' },
          product: { id: productId, brandName: 'Amoxil 500' },
          unit: { id: units.box, nameEn: 'Box', factor: 100 },
          quantity: 2,
          baseQuantity: 200,
          available: 500,
        },
      ],
    });
    // A draft moves nothing.
    expect(await balance(lotId, locations.store)).toBe(500);

    const posted = await as(app, manager, 'post', `/stock-transfers/${id}/post`).send();
    expect(posted.status, JSON.stringify(posted.body)).toBe(200);
    expect(posted.body).toMatchObject({ status: 'posted', postedDate: today(), postedBy: expect.any(String) });
    expect(await balance(lotId, locations.store)).toBe(300);
    expect(await balance(lotId, locations.sellable)).toBe(200);

    const movements = await db
      .selectFrom('stock_movement')
      .select(['movement_type', 'qty_delta', 'location_id', 'unit_cost', 'doc_type', 'doc_id', 'doc_line_id'])
      .where('doc_type', '=', 'TRF')
      .orderBy('qty_delta')
      .execute();
    expect(movements).toEqual([
      expect.objectContaining({ movement_type: 'transfer_out', qty_delta: -200, location_id: locations.store }),
      expect.objectContaining({ movement_type: 'transfer_in', qty_delta: 200, location_id: locations.sellable }),
    ]);
    expect(movements.every((m) => Number(m.unit_cost) === 2.5 && m.doc_id === id && m.doc_line_id !== null)).toBe(true);
    expect(await reconcileLedger(db)).toEqual([]);

    // The product's stock shows the lot in both places.
    const stock = await as(app, manager, 'get', `/products/${productId}/stock`).send();
    expect(stock.body).toMatchObject({ onHand: 500, sellable: 200 });

    expect(await auditOf('stock_transfer.created')).toEqual([
      expect.objectContaining({ entity_id: id, data: expect.objectContaining({ lines: 1 }) }),
    ]);
    expect(await auditOf('stock_transfer.posted')).toEqual([
      expect.objectContaining({ entity_id: id, data: expect.objectContaining({ baseUnits: 200 }) }),
    ]);

    // Posted is final: no edit, no second post, no cancel, and the database refuses too.
    const again = await as(app, manager, 'post', `/stock-transfers/${id}/post`).send();
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'STOCK_TRANSFER_STATUS', details: { status: 'posted' } });
    expect((await as(app, manager, 'put', `/stock-transfers/${id}`).send(body(lotId))).status).toBe(409);
    expect((await as(app, manager, 'post', `/stock-transfers/${id}/cancel`).send({ reason: 'x' })).status).toBe(409);
    await expect(
      pgErrorCode(owner.db.updateTable('stock_transfer').set({ notes: 'changed' }).where('id', '=', id).execute()),
    ).resolves.toBe('23001');
    await expect(
      pgErrorCode(owner.db.deleteFrom('stock_transfer_line').where('stock_transfer_id', '=', id).execute()),
    ).resolves.toBe('23001');
  });

  it('edits a draft, then cancels it with a reason and moves nothing', async () => {
    const lotId = await receive(500);
    const id = (await draft(lotId)).body.id as string;
    const edited = await as(app, manager, 'put', `/stock-transfers/${id}`).send(
      body(lotId, { lines: [{ lotId, productUnitId: units.capsule, quantity: 30 }] }),
    );
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body.lines).toEqual([expect.objectContaining({ quantity: 30, baseQuantity: 30 })]);

    expect((await as(app, manager, 'post', `/stock-transfers/${id}/cancel`).send({ reason: ' ' })).status).toBe(400);
    const cancelled = await as(app, manager, 'post', `/stock-transfers/${id}/cancel`).send({ reason: 'Not needed' });
    expect(cancelled.body).toMatchObject({ status: 'cancelled', cancelReason: 'Not needed' });
    expect(await balance(lotId, locations.store)).toBe(500);
    expect((await as(app, manager, 'post', `/stock-transfers/${id}/post`).send()).status).toBe(409);
    expect(await auditOf('stock_transfer.cancelled')).toHaveLength(1);
  });

  it('never takes more than the source holds, when saved or when posted', async () => {
    const lotId = await receive(150);
    const tooMuch = await draft(lotId);
    expect(tooMuch.status).toBe(400);
    expect(fieldOf(tooMuch)).toEqual(['body', 'lines', 0, 'quantity']);

    // Saved while there was enough, then the stock went elsewhere first.
    const first = (await draft(lotId, { lines: [{ lotId, productUnitId: units.box, quantity: 1 }] })).body.id as string;
    const second = (await draft(lotId, { lines: [{ lotId, productUnitId: units.box, quantity: 1 }] })).body
      .id as string;
    expect((await as(app, manager, 'post', `/stock-transfers/${first}/post`).send()).status).toBe(200);
    const late = await as(app, manager, 'post', `/stock-transfers/${second}/post`).send();
    expect(late.status).toBe(422);
    expect(late.body.error).toMatchObject({
      code: 'STOCK_TRANSFER_NOT_VALID',
      details: { issues: [expect.objectContaining({ path: ['body', 'lines', 0, 'quantity'] })] },
    });
    expect(await balance(lotId, locations.store)).toBe(50);
    expect(await reconcileLedger(db)).toEqual([]);
  });

  it('checks locations, lots and units', async () => {
    const lotId = await receive(500);
    const same = await draft(lotId, { toLocationId: locations.store });
    expect(same.status).toBe(400);
    expect(fieldOf(same)).toEqual(['body', 'toLocationId']);

    const unknown = await draft(lotId, { fromLocationId: '01900000-0000-7000-8000-000000000009' });
    expect(fieldOf(unknown)).toEqual(['body', 'fromLocationId']);

    // A lot that is not at the source has nothing to give.
    const elsewhere = await draft(lotId, { fromLocationId: locations.sellable, toLocationId: locations.store });
    expect(fieldOf(elsewhere)).toEqual(['body', 'lines', 0, 'quantity']);

    const noLot = await draft(lotId, {
      lines: [{ lotId: '01900000-0000-7000-8000-000000000009', productUnitId: units.box, quantity: 1 }],
    });
    expect(fieldOf(noLot)).toEqual(['body', 'lines', 0, 'lotId']);

    const medicineId = (
      await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
    ).id;
    const other = (
      await as(app, manager, 'post', '/products').send({
        brandName: 'Panadol',
        categoryId: medicineId,
        productClass: 'otc',
      })
    ).body.id as string;
    const otherUnit = (await as(app, manager, 'post', `/products/${other}/units`).send({ nameEn: 'Tablet', factor: 1 }))
      .body.id as string;
    const wrongUnit = await draft(lotId, { lines: [{ lotId, productUnitId: otherUnit, quantity: 1 }] });
    expect(fieldOf(wrongUnit)).toEqual(['body', 'lines', 0, 'productUnitId']);

    const repeated = await draft(lotId, {
      lines: [
        { lotId, productUnitId: units.box, quantity: 1 },
        { lotId, productUnitId: units.capsule, quantity: 1 },
      ],
    });
    expect(fieldOf(repeated)).toEqual(['body', 'lines', 1, 'lotId']);
  });

  it('moves expired, blocked and recalled stock only into quarantine', async () => {
    const expired = await receive(10, locations.store, '2020-01-31', 'OLD1');
    const lines = [{ lotId: expired, productUnitId: units.capsule, quantity: 5 }];
    const toShelf = await draft(expired, { lines });
    expect(toShelf.status).toBe(400);
    expect(toShelf.body.error.details.issues[0]).toMatchObject({
      path: ['body', 'lines', 0, 'lotId'],
      message: 'An expired lot goes only into Quarantine',
    });
    // Nor out of quarantine to the store: it waits there for a return or disposal.
    const held = await receive(10, locations.quarantine, '2020-01-31', 'OLD2');
    const release = await draft(
      held,
      {
        fromLocationId: locations.quarantine,
        toLocationId: locations.store,
        lines: [{ lotId: held, productUnitId: units.capsule, quantity: 5 }],
      },
      pharmacist,
    );
    expect(fieldOf(release)).toEqual(['body', 'lines', 0, 'lotId']);
    const toQuarantine = await draft(expired, { toLocationId: locations.quarantine, lines });
    expect(toQuarantine.status, JSON.stringify(toQuarantine.body)).toBe(201);

    const lotId = await receive(500);
    const id = (await draft(lotId)).body.id as string;
    // Blocked after the draft was saved: posting checks again.
    await sql`UPDATE batch SET status = 'recalled' WHERE id = (SELECT batch_id FROM lot WHERE id = ${lotId})`.execute(
      owner.db,
    );
    const post = await as(app, manager, 'post', `/stock-transfers/${id}/post`).send();
    expect(post.status).toBe(422);
    expect(post.body.error.details.issues[0].message).toBe('A recalled batch goes only into Quarantine');
    expect(await balance(lotId, locations.sellable)).toBe(0);
    // Into quarantine it may go.
    const quarantine = await draft(lotId, { toLocationId: locations.quarantine });
    expect(quarantine.status, JSON.stringify(quarantine.body)).toBe(201);
  });

  it('releases stock from quarantine only with batches.block', async () => {
    const lotId = await receive(300, locations.quarantine);
    const release = { fromLocationId: locations.quarantine, toLocationId: locations.store };
    const refused = await draft(lotId, release, manager);
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatchObject({ code: 'FORBIDDEN', details: { permission: 'batches.block' } });

    const id = (await draft(lotId, release, pharmacist)).body.id as string;
    expect((await as(app, manager, 'post', `/stock-transfers/${id}/post`).send()).status).toBe(403);
    expect((await as(app, pharmacist, 'post', `/stock-transfers/${id}/post`).send()).status).toBe(200);
    expect(await balance(lotId, locations.store)).toBe(200);

    // Into quarantine needs no more than inventory.adjust.
    const back = await draft(lotId, { fromLocationId: locations.store, toLocationId: locations.quarantine }, manager);
    expect(back.status, JSON.stringify(back.body)).toBe(201);
  });

  it('lists the branch transfers, and only the permitted may read or make them', async () => {
    const lotId = await receive(500);
    const first = (await draft(lotId)).body.id as string;
    await as(app, manager, 'post', `/stock-transfers/${first}/post`).send();
    await draft(lotId, { lines: [{ lotId, productUnitId: units.capsule, quantity: 1 }] });

    const all = await as(app, auditor, 'get', '/stock-transfers').send();
    expect(all.status).toBe(200);
    expect(all.body.total).toBe(2);
    expect(all.body.transfers[0]).toMatchObject({ status: 'draft', lines: 1, from: { kind: 'store' } });
    const posted = await as(app, auditor, 'get', '/stock-transfers?status=posted').send();
    expect(posted.body.transfers.map((t: { id: string }) => t.id)).toEqual([first]);
    expect((await as(app, auditor, 'get', `/stock-transfers/${first}`).send()).status).toBe(200);

    expect((await draft(lotId, {}, auditor)).status).toBe(403);
    expect((await as(app, cashier, 'get', '/stock-transfers').send()).status).toBe(403);
    expect((await as(app, cashier, 'get', `/stock-transfers/${first}`).send()).status).toBe(403);
    expect((await as(app, manager, 'get', '/stock-transfers/01900000-0000-7000-8000-000000000009').send()).status).toBe(
      404,
    );
  });
});
