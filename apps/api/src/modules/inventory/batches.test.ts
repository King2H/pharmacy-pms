import { addDays, businessDate } from '@pms/shared';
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
  await addStaff(db, 'pharmacist', { branchIds: [branchId], roles: ['pharmacist'] });
  pharmacist = await signIn(app, 'pharmacist');
  managerId = await addStaff(db, 'manager', {
    branchIds: [branchId],
    roles: ['inventory_manager'],
    permissions: ['purchasing.manage'],
  });
  manager = await signIn(app, 'manager');
  await addStaff(db, 'auditor', { branchIds: [branchId], permissions: ['reports.stock'] });
  auditor = await signIn(app, 'auditor');
  await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
  cashier = await signIn(app, 'cashier');
  const medicineId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  const product = async (brandName: string) =>
    (await as(app, manager, 'post', '/products').send({ brandName, categoryId: medicineId, productClass: 'rx' })).body
      .id as string;
  productId = await product('Amoxil 500');
  otherProductId = await product('Augmentin 625');
  const add = async (body: Record<string, unknown>) =>
    ((await as(app, manager, 'post', `/products/${productId}/units`).send(body)).body as { id: string }).id;
  units = { capsule: await add({ nameEn: 'Capsule', factor: 1 }), box: await add({ nameEn: 'Box', factor: 100 }) };
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

/** A new lot of `quantity` capsules of a batch at a location. */
const receive = async (
  quantity: number,
  options: { locationId?: string; batchNo?: string; expiry?: string; product?: string } = {},
) =>
  (
    await withTransaction(db, (tx) =>
      receiveStock(tx, {
        branchId,
        businessDate: today(),
        docType: 'OPN',
        docId: '00000000-0000-7000-8000-000000000001',
        source: 'opening',
        movementType: 'opening',
        userId: managerId,
        lines: [
          {
            productId: options.product ?? productId,
            batchNo: options.batchNo ?? 'AM2301',
            expiry: { date: options.expiry ?? '2030-12-31', precision: 'day' },
            mfgDate: null,
            locationId: options.locationId ?? locations.store,
            baseQuantity: quantity,
            unitCost: '2.5000',
          },
        ],
      }),
    )
  )[0] as string;

const batchOf = async (lotId: string) =>
  (await db.selectFrom('lot').select('batch_id').where('id', '=', lotId).executeTakeFirstOrThrow()).batch_id;

const balance = async (lotId: string, locationId: string) =>
  (
    await db
      .selectFrom('stock_balance')
      .select('qty_on_hand')
      .where('lot_id', '=', lotId)
      .where('location_id', '=', locationId)
      .executeTakeFirst()
  )?.qty_on_hand ?? 0;

const auditOf = (action: string) =>
  db
    .selectFrom('audit_event')
    .select(['entity_id', 'data'])
    .where('seq', '>', mark)
    .where('action', '=', action)
    .orderBy('seq')
    .execute();

describe('batch block and unblock', () => {
  it('blocks a batch where it is, so none of it can be sold, and unblocks it, keeping the history', async () => {
    const lotId = await receive(300, { locationId: locations.sellable });
    const batchId = await batchOf(lotId);

    const blocked = await as(app, pharmacist, 'post', `/batches/${batchId}/block`).send({
      reason: ' Damaged cartons ',
      reference: 'QA-7',
    });
    expect(blocked.status, JSON.stringify(blocked.body)).toBe(200);
    expect(blocked.body).toMatchObject({
      status: 'blocked',
      batchNo: 'AM2301',
      onHand: 300,
      history: [
        { action: 'block', reason: 'Damaged cartons', reference: 'QA-7', recall: null, by: expect.any(String) },
      ],
      stock: [{ lotId, location: { kind: 'sellable' }, quantity: 300 }],
    });
    // Held where it is: nothing moves, but nothing can be sold.
    expect(await balance(lotId, locations.sellable)).toBe(300);
    expect((await as(app, auditor, 'get', `/products/${productId}/stock`).send()).body).toMatchObject({
      onHand: 300,
      sellable: 0,
    });
    const again = await as(app, pharmacist, 'post', `/batches/${batchId}/block`).send({ reason: 'x' });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'BATCH_STATUS', details: { status: 'blocked', action: 'block' } });

    const unblocked = await as(app, pharmacist, 'post', `/batches/${batchId}/unblock`).send({
      reason: 'Checked: fine',
    });
    expect(unblocked.body.status).toBe('ok');
    expect(unblocked.body.history.map((e: { action: string }) => e.action)).toEqual(['block', 'unblock']);
    expect((await as(app, pharmacist, 'post', `/batches/${batchId}/unblock`).send({ reason: 'x' })).status).toBe(409);
    expect(await auditOf('batch.blocked')).toEqual([
      expect.objectContaining({ entity_id: batchId, data: expect.objectContaining({ reference: 'QA-7' }) }),
    ]);
    expect(await auditOf('batch.unblocked')).toHaveLength(1);

    // History never changes.
    await expect(pgErrorCode(owner.db.updateTable('batch_block').set({ reason: 'edited' }).execute())).resolves.toBe(
      '23001',
    );
  });

  it('lets only those who decide on quarantine change a batch, and those with stock rights read it', async () => {
    const batchId = await batchOf(await receive(10));
    expect((await as(app, manager, 'post', `/batches/${batchId}/block`).send({ reason: 'x' })).status).toBe(403);
    expect((await as(app, auditor, 'post', `/recalls`).send({})).status).toBe(403);
    expect((await as(app, cashier, 'get', '/batches').send()).status).toBe(403);
    expect((await as(app, cashier, 'get', `/batches/${batchId}`).send()).status).toBe(403);
    expect((await as(app, manager, 'get', `/batches/${batchId}`).send()).status).toBe(200);
    expect((await as(app, auditor, 'get', '/recalls').send()).status).toBe(200);
    expect((await as(app, auditor, 'get', '/batches/01900000-0000-7000-8000-000000000009').send()).status).toBe(404);
  });

  it('lists batches with what the branch holds, by status and by search', async () => {
    await receive(10);
    await receive(5, { batchNo: 'AM2302' });
    const other = await batchOf(await receive(7, { batchNo: 'AG1', product: otherProductId }));
    await as(app, pharmacist, 'post', `/batches/${other}/block`).send({ reason: 'x' });

    const all = await as(app, auditor, 'get', '/batches').send();
    expect(all.body.total).toBe(3);
    const blocked = await as(app, auditor, 'get', '/batches?status=blocked').send();
    expect(blocked.body.batches).toEqual([
      expect.objectContaining({
        id: other,
        batchNo: 'AG1',
        status: 'blocked',
        onHand: 7,
        product: expect.objectContaining({ brandName: 'Augmentin 625' }),
      }),
    ]);
    const search = await as(app, auditor, 'get', '/batches?search=amoxil').send();
    expect(search.body.batches.map((b: { batchNo: string }) => b.batchNo).sort()).toEqual(['AM2301', 'AM2302']);
    expect((await as(app, auditor, 'get', '/batches?search=2302').send()).body.total).toBe(1);
  });
});

describe('recalls', () => {
  it("recalls every batch with the numbers at once and moves the branch's stock of them to Quarantine", async () => {
    const shelf = await receive(200, { locationId: locations.sellable });
    const store = await receive(500);
    // The same number with another expiry is the same recall.
    const otherExpiry = await receive(40, { expiry: '2031-06-30' });
    const held = await receive(30, { locationId: locations.quarantine });
    const second = await receive(60, { batchNo: 'AM2302', locationId: locations.sellable });
    const untouched = await receive(80, { batchNo: 'AM2399', locationId: locations.sellable });

    const res = await as(app, pharmacist, 'post', '/recalls').send({
      productId,
      batchNos: ['am2301', 'AM2302'],
      reference: 'EFDA/REC/2026/12',
      reason: 'Out of specification: dissolution',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({
      number: `B01-RCL-${year()}-000001`,
      product: { id: productId, brandName: 'Amoxil 500' },
      reference: 'EFDA/REC/2026/12',
      createdBy: expect.any(String),
    });
    expect(
      res.body.batches.map((b: { batchNo: string; expiryDate: string }) => `${b.batchNo} ${b.expiryDate}`),
    ).toEqual(['AM2301 2030-12-31', 'AM2301 2031-06-30', 'AM2302 2030-12-31']);
    expect(res.body.moved).toHaveLength(4);
    expect(res.body.moved).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          lotId: shelf,
          from: expect.objectContaining({ kind: 'sellable' }),
          to: expect.objectContaining({ kind: 'quarantine' }),
          quantity: 200,
        }),
        expect.objectContaining({ lotId: store, from: expect.objectContaining({ kind: 'store' }), quantity: 500 }),
      ]),
    );

    for (const [lot, quantity] of [
      [shelf, 200],
      [store, 500],
      [otherExpiry, 40],
      [held, 30],
      [second, 60],
    ] as const) {
      expect(await balance(lot, locations.quarantine), lot).toBe(quantity);
    }
    expect(await balance(shelf, locations.sellable)).toBe(0);
    expect(await balance(untouched, locations.sellable)).toBe(80);
    expect(await reconcileLedger(db)).toEqual([]);

    const statuses = await db.selectFrom('batch').select(['batch_no', 'status']).orderBy('batch_no').execute();
    expect(statuses.filter((b) => b.status === 'recalled').map((b) => b.batch_no)).toEqual([
      'AM2301',
      'AM2301',
      'AM2302',
    ]);
    const batchId = await batchOf(shelf);
    const batch = (await as(app, auditor, 'get', `/batches/${batchId}`).send()).body;
    expect(batch.history).toEqual([
      expect.objectContaining({
        action: 'recall',
        reference: 'EFDA/REC/2026/12',
        recall: { id: res.body.id, number: res.body.number },
      }),
    ]);

    // A recall is final.
    const unblock = await as(app, pharmacist, 'post', `/batches/${batchId}/unblock`).send({ reason: 'x' });
    expect(unblock.status).toBe(409);
    await expect(
      pgErrorCode(sql`UPDATE batch SET status = 'ok' WHERE id = ${batchId}`.execute(owner.db)),
    ).resolves.toBe('23001');
    // And recalled stock goes nowhere but Quarantine.
    const out = await as(app, pharmacist, 'post', '/stock-transfers').send({
      fromLocationId: locations.quarantine,
      toLocationId: locations.store,
      lines: [{ lotId: shelf, productUnitId: units.capsule, quantity: 1 }],
    });
    expect(out.body.error.details.issues[0].message).toBe('A recalled batch goes only into Quarantine');

    expect(await auditOf('batch.recalled')).toEqual([
      expect.objectContaining({
        entity_id: res.body.id,
        data: expect.objectContaining({ quarantinedBaseUnits: 800 }),
      }),
    ]);
    const list = await as(app, auditor, 'get', '/recalls').send();
    expect(list.body).toMatchObject({ total: 1, recalls: [{ id: res.body.id, batches: 3 }] });
    expect((await as(app, auditor, 'get', `/recalls/${res.body.id}`).send()).body).toEqual(res.body);
  });

  it('refuses batch numbers the product never had, and recalls nothing then', async () => {
    await receive(10);
    const res = await as(app, pharmacist, 'post', '/recalls').send({
      productId,
      batchNos: ['AM2301', 'NOPE'],
      reference: 'R-1',
      reason: 'x',
    });
    expect(res.status).toBe(400);
    expect(res.body.error.details.issues[0].path).toEqual(['body', 'batchNos', 1]);
    expect((await db.selectFrom('batch').select('status').executeTakeFirstOrThrow()).status).toBe('ok');
    const otherProduct = await as(app, pharmacist, 'post', '/recalls').send({
      productId: otherProductId,
      batchNos: ['AM2301'],
      reference: 'R-1',
      reason: 'x',
    });
    expect(otherProduct.body.error.details.issues[0].path).toEqual(['body', 'batchNos', 0]);
  });
});

describe('recall trace', () => {
  it('shows where a batch came from and went, with the documents that moved it', async () => {
    const supplierId = (await as(app, manager, 'post', '/suppliers').send({ name: 'Ethio Pharma Import' })).body.id;
    const draft = await as(app, manager, 'post', '/goods-receipts').send({
      supplierId,
      supplierInvoiceNo: 'INV-9',
      invoiceDate: today(),
      lines: [
        {
          productUnitId: units.box,
          batchNo: 'AM2301',
          expiry: addDays(today(), 730),
          paidQty: 3,
          bonusQty: 0,
          unitCost: '250',
          locationId: locations.store,
        },
      ],
    });
    expect(draft.status, JSON.stringify(draft.body)).toBe(201);
    const posted = await as(app, manager, 'post', `/goods-receipts/${draft.body.id}/post`).send({
      confirmWarnings: true,
    });
    expect(posted.status, JSON.stringify(posted.body)).toBe(200);
    const lotId = posted.body.lines[0].lotId as string;
    const transfer = await as(app, manager, 'post', '/stock-transfers').send({
      fromLocationId: locations.store,
      toLocationId: locations.sellable,
      lines: [{ lotId, productUnitId: units.box, quantity: 1 }],
    });
    await as(app, manager, 'post', `/stock-transfers/${transfer.body.id}/post`).send();

    const batch = (await as(app, auditor, 'get', `/batches/${await batchOf(lotId)}`).send()).body;
    expect(batch.lots).toEqual([
      {
        lotId,
        source: 'receipt',
        receivedAt: expect.any(String),
        onHand: 300,
        document: { type: 'GRN', id: draft.body.id, number: draft.body.number, party: 'Ethio Pharma Import' },
      },
    ]);
    expect(
      batch.movements.map(
        (m: { movementType: string; quantity: number; location: { kind: string }; document: { number: string } }) => [
          m.movementType,
          m.quantity,
          m.location.kind,
          m.document.number,
        ],
      ),
    ).toEqual([
      ['receipt', 300, 'store', draft.body.number],
      ['transfer_out', -100, 'store', transfer.body.number],
      ['transfer_in', 100, 'sellable', transfer.body.number],
    ]);
    expect(
      batch.stock.map((s: { location: { kind: string }; quantity: number }) => [s.location.kind, s.quantity]),
    ).toEqual(
      expect.arrayContaining([
        ['store', 200],
        ['sellable', 100],
      ]),
    );
  });
});
