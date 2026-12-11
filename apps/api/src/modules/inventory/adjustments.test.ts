import { businessDate } from '@pms/shared';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import { openTestDatabases, pgErrorCode, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, STAFF_PIN, type Signed } from '../../tests/staff.js';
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
let ownerUser: Signed;
let auditor: Signed;
let cashier: Signed;
let pharmacistId: string;
let ownerId: string;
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
  // Seeded limits: pharmacist 1000, inventory manager 5000, owner none.
  pharmacistId = await addStaff(db, 'pharmacist', { branchIds: [branchId], roles: ['pharmacist'], pin: true });
  pharmacist = await signIn(app, 'pharmacist');
  await addStaff(db, 'manager', { branchIds: [branchId], roles: ['inventory_manager'], pin: true });
  manager = await signIn(app, 'manager');
  ownerId = await addStaff(db, 'owner', { branchIds: [branchId], roles: ['owner'], pin: true });
  ownerUser = await signIn(app, 'owner');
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

/** A lot of `quantity` capsules received at a location, at 2.50 a capsule. */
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
        userId: ownerId,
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

const out = (lotId: string, quantity: number, overrides: Record<string, unknown> = {}) => ({
  reason: 'breakage',
  note: 'Dropped a carton',
  lines: [{ lotId, locationId: locations.store, productUnitId: units.box, quantity }],
  ...overrides,
});

const adjust = (body: Record<string, unknown>, who = manager) => as(app, who, 'post', '/stock-adjustments').send(body);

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

const approval = (username: string, extra: Record<string, unknown> = {}) => ({
  username,
  pin: STAFF_PIN,
  reason: 'Checked the broken carton',
  ...extra,
});

describe('stock adjustments', () => {
  it('posts an adjustment within the limit at once, at the lot cost', async () => {
    const lotId = await receive(500);
    const res = await adjust(out(lotId, -2));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({
      number: `B01-ADJ-${year()}-000001`,
      reason: 'breakage',
      note: 'Dropped a carton',
      businessDate: today(),
      value: '500.0000',
      createdBy: 'manager Bekele',
      approvedBy: null,
      approvalReason: null,
      lines: [
        {
          lineNo: 1,
          lot: { id: lotId, batchNo: 'L1', source: 'receipt' },
          product: { id: productId },
          location: { id: locations.store, kind: 'store' },
          unit: { id: units.box, factor: 100 },
          quantity: -2,
          baseQuantity: -200,
          unitCost: '2.5000',
          value: '-500.0000',
        },
      ],
    });
    expect(await balance(lotId, locations.store)).toBe(300);
    const movements = await db
      .selectFrom('stock_movement')
      .select(['movement_type', 'qty_delta', 'unit_cost', 'doc_type', 'doc_id'])
      .where('doc_type', '=', 'ADJ')
      .execute();
    expect(movements).toEqual([
      { movement_type: 'adjustment', qty_delta: -200, unit_cost: '2.5000', doc_type: 'ADJ', doc_id: res.body.id },
    ]);
    const [event] = await auditOf('stock_adjustment.posted');
    expect(event?.entity_id).toBe(res.body.id);
    expect(event?.data).toMatchObject({ reason: 'breakage', lines: 1, baseUnitsOut: 200, value: '500.00' });
    // The batch trace names the adjustment.
    const batch = await db.selectFrom('lot').select('batch_id').where('id', '=', lotId).executeTakeFirstOrThrow();
    const trace = await as(app, manager, 'get', `/batches/${batch.batch_id}`);
    expect(trace.body.movements.at(-1)).toMatchObject({
      movementType: 'adjustment',
      quantity: -200,
      document: { type: 'ADJ', id: res.body.id, number: res.body.number },
    });
    expect(await reconcileLedger(db)).toEqual([]);
  });

  it('brings found stock of a batch the branch has no lot of in as a new lot, at the last bought cost', async () => {
    await receive(100);
    const res = await adjust({
      reason: 'found',
      note: 'Behind the shelf',
      lines: [
        { batchNo: 'n9', expiry: '06/2031', locationId: locations.sellable, productUnitId: units.capsule, quantity: 7 },
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const [line] = res.body.lines;
    expect(line).toMatchObject({
      lot: { batchNo: 'N9', expiryDate: '2031-06-30', expiryPrecision: 'month', source: 'found' },
      location: { kind: 'sellable' },
      baseQuantity: 7,
      unitCost: '2.5000',
      value: '17.5000',
    });
    expect(await balance(line.lot.id, locations.sellable)).toBe(7);
    const lot = await db
      .selectFrom('lot')
      .select(['source', 'doc_type', 'doc_id'])
      .where('id', '=', line.lot.id)
      .executeTakeFirstOrThrow();
    expect(lot).toEqual({ source: 'found', doc_type: 'ADJ', doc_id: res.body.id });
    expect(await reconcileLedger(db)).toEqual([]);
  });

  it('values a find of a product never bought at nothing', async () => {
    const res = await adjust({
      reason: 'found',
      note: 'Sample box',
      lines: [
        { batchNo: 'S1', expiry: '2031-01-31', locationId: locations.store, productUnitId: units.box, quantity: 1 },
      ],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({ value: '0.0000', lines: [{ unitCost: '0.0000', baseQuantity: 100 }] });
  });

  it("asks for a second user's approval above the user's limit, and records it", async () => {
    const lotId = await receive(1000);
    // 5 boxes = 500 capsules × 2.50 = 1250, above the pharmacist's 1000.
    const refused = await adjust(out(lotId, -5), pharmacist);
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatchObject({
      code: 'APPROVAL_REQUIRED',
      details: { permission: 'inventory.adjust_approve' },
    });
    expect(await balance(lotId, locations.store)).toBe(1000);

    const self = await adjust(out(lotId, -5, { approval: approval('pharmacist') }), pharmacist);
    expect(self.body.error).toMatchObject({ code: 'APPROVAL_FAILED', details: { reason: 'same_user' } });
    // The inventory manager adjusts, but may not approve.
    const notPermitted = await adjust(out(lotId, -5, { approval: approval('manager') }), pharmacist);
    expect(notPermitted.body.error).toMatchObject({ code: 'APPROVAL_FAILED', details: { reason: 'not_permitted' } });
    const wrongPin = await adjust(out(lotId, -5, { approval: approval('owner', { pin: '0000' }) }), pharmacist);
    expect(wrongPin.body.error).toMatchObject({ code: 'APPROVAL_FAILED', details: { reason: 'invalid_credentials' } });
    expect(await balance(lotId, locations.store)).toBe(1000);

    const approved = await adjust(out(lotId, -5, { approval: approval('owner') }), pharmacist);
    expect(approved.status, JSON.stringify(approved.body)).toBe(201);
    expect(approved.body).toMatchObject({
      value: null, // the pharmacist does not see costs
      approvedBy: 'owner Bekele',
      approvalReason: 'Checked the broken carton',
      lines: [{ unitCost: null, value: null, baseQuantity: -500 }],
    });
    expect(await balance(lotId, locations.store)).toBe(500);
    const stored = await db
      .selectFrom('approval')
      .select(['permission_code', 'requested_by', 'approved_by', 'subject_type', 'subject_id', 'details'])
      .executeTakeFirstOrThrow();
    expect(stored).toMatchObject({
      permission_code: 'inventory.adjust_approve',
      requested_by: pharmacistId,
      approved_by: ownerId,
      subject_type: 'stock_adjustment',
      subject_id: approved.body.id,
      details: { value: '1250.00', reason: 'breakage' },
    });
    const [event] = await auditOf('stock_adjustment.posted');
    expect(event?.data).toMatchObject({ approvalId: expect.any(String), value: '1250.00' });
  });

  it('needs no approval within the limit, and none for a role without a limit', async () => {
    const lotId = await receive(1000);
    // 4 boxes = 1000: at the limit, not above it.
    expect((await adjust(out(lotId, -4), pharmacist)).status).toBe(201);
    expect((await adjust(out(lotId, -6, { reason: 'loss' }), ownerUser)).status).toBe(201);
    expect(await balance(lotId, locations.store)).toBe(0);
  });

  it("takes the user's limit from their roles, as the role editor sets it", async () => {
    const lotId = await receive(1000);
    const role = await db.selectFrom('role').select('id').where('code', '=', 'pharmacist').executeTakeFirstOrThrow();
    const changed = await as(app, ownerUser, 'patch', `/roles/${role.id}`).send({ adjustmentLimit: '100' });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(changed.body.adjustmentLimit).toBe('100.00');
    expect((await adjust(out(lotId, -1), pharmacist)).body.error.code).toBe('APPROVAL_REQUIRED');
    await as(app, ownerUser, 'patch', `/roles/${role.id}`).send({ adjustmentLimit: null });
    expect((await adjust(out(lotId, -9), pharmacist)).status).toBe(201);
    // A user whose roles do not set a limit for adjusting (a role made for them) needs approval for any value.
    await addStaff(db, 'clerk', { branchIds: [branchId], permissions: ['inventory.adjust'] });
    const clerk = await signIn(app, 'clerk');
    expect((await adjust(out(lotId, -1), clerk)).body.error.code).toBe('APPROVAL_REQUIRED');
  });

  it('takes out only what is there, and held-back stock only by a disposal or a supplier return', async () => {
    const lotId = await receive(150);
    const tooMuch = await adjust(out(lotId, -2));
    expect(tooMuch.status).toBe(400);
    expect(fieldOf(tooMuch)).toEqual(['body', 'lines', 0, 'quantity']);

    const expired = await receive(100, locations.store, '2020-01-31', 'OLD');
    const leaving = await adjust(out(expired, -1));
    expect(fieldOf(leaving)).toEqual(['body', 'lines', 0, 'lotId']);
    expect(leaving.body.error.message).toBe('Expired stock leaves only by a disposal or a return to the supplier');

    const quarantined = await receive(100, locations.quarantine, '2030-12-31', 'Q1');
    const fromQuarantine = await adjust({
      ...out(quarantined, -1),
      lines: [{ lotId: quarantined, locationId: locations.quarantine, productUnitId: units.box, quantity: -1 }],
    });
    expect(fromQuarantine.body.error.message).toBe(
      'Stock in Quarantine leaves only by a disposal or a return to the supplier',
    );
  });

  it('adds held-back stock only into Quarantine', async () => {
    const found = (locationId: string) =>
      adjust({
        reason: 'found',
        note: 'Old stock in a drawer',
        lines: [{ batchNo: 'OLD', expiry: '2020-01-31', locationId, productUnitId: units.box, quantity: 1 }],
      });
    const toShelf = await found(locations.sellable);
    expect(toShelf.status).toBe(400);
    expect(fieldOf(toShelf)).toEqual(['body', 'lines', 0, 'locationId']);
    expect(toShelf.body.error.message).toBe('Expired stock goes only into Quarantine');
    expect((await found(locations.quarantine)).status).toBe(201);

    const lotId = await receive(100);
    await db.updateTable('batch').set({ status: 'blocked' }).where('batch_no', '=', 'L1').execute();
    const back = await adjust({
      reason: 'correction',
      note: 'Miscounted',
      lines: [{ lotId, locationId: locations.sellable, productUnitId: units.capsule, quantity: 3 }],
    });
    expect(back.body.error.message).toBe('A blocked batch goes only into Quarantine');
  });

  it('checks lots, locations and units against the branch', async () => {
    const lotId = await receive(100);
    const medicineId = (
      await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
    ).id;
    const otherProduct = (
      await as(app, manager, 'post', '/products').send({
        brandName: 'Other',
        categoryId: medicineId,
        productClass: 'otc',
      })
    ).body.id as string;
    const other = (
      await as(app, manager, 'post', `/products/${otherProduct}/units`).send({ nameEn: 'Each', factor: 1 })
    ).body.id as string;
    const line = { lotId, locationId: locations.store, productUnitId: units.box, quantity: -1 };
    const cases: [Record<string, unknown>, string][] = [
      [{ lotId: '01900000-0000-7000-8000-000000000009' }, 'lotId'],
      [{ locationId: '01900000-0000-7000-8000-000000000009' }, 'locationId'],
      [{ productUnitId: other }, 'productUnitId'],
    ];
    for (const [change, field] of cases) {
      const res = await adjust({ reason: 'loss', note: 'Missing', lines: [{ ...line, ...change }] });
      expect(res.status).toBe(400);
      expect(fieldOf(res)).toEqual(['body', 'lines', 0, field]);
    }
    const madeLate = await adjust({
      reason: 'found',
      note: 'Behind the shelf',
      lines: [
        {
          batchNo: 'M1',
          expiry: '2031-01-31',
          mfgDate: '2031-02-01',
          locationId: locations.store,
          productUnitId: units.box,
          quantity: 1,
        },
      ],
    });
    expect(fieldOf(madeLate)).toEqual(['body', 'lines', 0, 'mfgDate']);
  });

  it('lists and shows adjustments, costs only with costs.view, to those who may read them', async () => {
    const lotId = await receive(500);
    const posted = (await adjust(out(lotId, -1))).body;
    await adjust({ ...out(lotId, 1), reason: 'correction', note: 'Counted again' });
    const list = await as(app, manager, 'get', '/stock-adjustments');
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(2);
    expect(list.body.adjustments[0]).toMatchObject({ reason: 'correction', lines: 1, value: '250.0000' });
    const filtered = await as(app, auditor, 'get', '/stock-adjustments?reason=breakage');
    expect(filtered.body).toMatchObject({ total: 1, adjustments: [{ id: posted.id, value: null }] });
    const shown = await as(app, auditor, 'get', `/stock-adjustments/${posted.id}`);
    expect(shown.body).toMatchObject({ value: null, lines: [{ unitCost: null, value: null }] });
    expect((await as(app, cashier, 'get', '/stock-adjustments')).status).toBe(403);
    expect((await adjust(out(lotId, -1), cashier)).status).toBe(403);
    expect((await as(app, manager, 'get', '/stock-adjustments/01900000-0000-7000-8000-000000000009')).status).toBe(404);
  });

  it('never changes a posted adjustment', async () => {
    const lotId = await receive(500);
    const { id } = (await adjust(out(lotId, -1))).body;
    expect(await pgErrorCode(sql`UPDATE stock_adjustment SET note = 'other' WHERE id = ${id}`.execute(owner.db))).toBe(
      '23001',
    );
    expect(
      await pgErrorCode(sql`DELETE FROM stock_adjustment_line WHERE stock_adjustment_id = ${id}`.execute(owner.db)),
    ).toBe('23001');
    expect(await pgErrorCode(sql`UPDATE stock_adjustment SET note = 'other' WHERE id = ${id}`.execute(db))).toBe(
      '42501',
    );
  });
});
