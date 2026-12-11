import { addDays, businessDate, type OpeningStockColumn, type OpeningStockRow } from '@pms/shared';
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
let keeper: Signed;
let keeperId: string;
let manager: Signed;
let cashier: Signed;
let productId: string;
let code: string;
let units: { tablet: string; strip: string; box: string };
let mark: string;

const today = () => businessDate(new Date());
const BOX_BARCODE = '5901234123457';

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  branchId = setup.branch.id;
  locations = Object.fromEntries(setup.locations.map((l) => [l.kind, l.id])) as typeof locations;
  app = createApp({ db });
  keeperId = await addStaff(db, 'keeper', { branchIds: [branchId], roles: ['pharmacist'] });
  keeper = await signIn(app, 'keeper');
  await addStaff(db, 'manager', { branchIds: [branchId], roles: ['inventory_manager'] });
  manager = await signIn(app, 'manager');
  await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
  cashier = await signIn(app, 'cashier');
  const medicineId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  const product = (
    await as(app, manager, 'post', '/products').send({
      brandName: 'Amoxil 500',
      categoryId: medicineId,
      productClass: 'rx',
    })
  ).body as { id: string; internalCode: string };
  productId = product.id;
  code = product.internalCode;
  const add = async (body: Record<string, unknown>) =>
    ((await as(app, manager, 'post', `/products/${productId}/units`).send(body)).body as { id: string }).id;
  units = {
    tablet: await add({ nameEn: 'Capsule', nameAm: 'ካፕሱል', factor: 1 }),
    strip: await add({ nameEn: 'Strip', factor: 10 }),
    box: await add({ nameEn: 'Box', factor: 100 }),
  };
  const barcode = await as(app, manager, 'post', `/products/${productId}/units/${units.box}/barcodes`).send({
    barcode: BOX_BARCODE,
  });
  expect(barcode.status, JSON.stringify(barcode.body)).toBe(201);
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

const row = (cells: Partial<Record<OpeningStockColumn, string>>, n = 2): OpeningStockRow => ({
  row: n,
  product_code: code,
  quantity: '3',
  unit: 'Box',
  batch_no: 'am2301',
  expiry: '12/2030',
  unit_cost: '450.00',
  ...cells,
});

const post = (rows: OpeningStockRow[], who = keeper) =>
  as(app, who, 'post', '/imports/opening-stock').send({ fileName: 'count.xlsx', rows });
const check = (rows: OpeningStockRow[], who = keeper) =>
  as(app, who, 'post', '/imports/opening-stock/check').send({ rows });

describe('opening stock', () => {
  it('posts a counted file: an OPN document, a lot per row in base units at cost per base unit, audited', async () => {
    const res = await post([
      row({}),
      row({ product_code: '', barcode: BOX_BARCODE, unit: '', batch_no: 'AM2302', expiry: '2031-06-30' }, 3),
      row({ unit: 'ካፕሱል', quantity: '15', unit_cost: '4.5', location: 'store', mfg_date: '01/2025' }, 4),
    ]);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const year = today().slice(0, 4);
    expect(res.body).toEqual({
      id: expect.any(String),
      number: `B01-OPN-${year}-000001`,
      businessDate: today(),
      fileName: 'count.xlsx',
      notes: null,
      lines: 3,
      postedAt: expect.any(String),
    });

    const stock = await as(app, manager, 'get', `/products/${productId}/stock`);
    expect(stock.status).toBe(200);
    expect(stock.body).toMatchObject({ productId, onHand: 615, sellable: 600 });
    expect(stock.body.lots).toEqual([
      expect.objectContaining({
        batchNo: 'AM2301',
        expiryDate: '2030-12-31',
        expiryPrecision: 'month',
        batchStatus: 'ok',
        quantity: 300,
        unitCost: '4.5000',
        source: 'opening',
        location: expect.objectContaining({ id: locations.sellable, kind: 'sellable' }),
      }),
      expect.objectContaining({
        batchNo: 'AM2301',
        quantity: 15,
        location: expect.objectContaining({ kind: 'store' }),
      }),
      expect.objectContaining({
        batchNo: 'AM2302',
        expiryDate: '2031-06-30',
        expiryPrecision: 'day',
        quantity: 300,
      }),
    ]);
    // One batch for the two lots of AM2301; its manufacturing date as first recorded.
    expect(await db.selectFrom('batch').select(['batch_no', 'mfg_date']).orderBy('batch_no').execute()).toEqual([
      { batch_no: 'AM2301', mfg_date: null },
      { batch_no: 'AM2302', mfg_date: null },
    ]);
    const lines = await db
      .selectFrom('opening_stock_line')
      .select(['line_no', 'product_unit_id', 'quantity', 'unit_cost'])
      .orderBy('line_no')
      .execute();
    expect(lines).toEqual([
      { line_no: 1, product_unit_id: units.box, quantity: 3, unit_cost: '450.0000' },
      { line_no: 2, product_unit_id: units.box, quantity: 3, unit_cost: '450.0000' },
      { line_no: 3, product_unit_id: units.tablet, quantity: 15, unit_cost: '4.5000' },
    ]);
    expect(
      await db.selectFrom('stock_movement').select(['movement_type', 'doc_type', 'doc_id']).distinct().execute(),
    ).toEqual([{ movement_type: 'opening', doc_type: 'OPN', doc_id: res.body.id }]);
    const audit = await db
      .selectFrom('audit_event')
      .select(['user_id', 'entity_id', 'data'])
      .where('seq', '>', mark)
      .where('action', '=', 'opening_stock.posted')
      .orderBy('seq')
      .execute();
    expect(audit).toEqual([
      {
        user_id: keeperId,
        entity_id: res.body.id,
        data: { number: res.body.number, fileName: 'count.xlsx', lines: 3, baseUnits: 615, warnings: 0 },
      },
    ]);
    expect((await as(app, keeper, 'get', '/opening-stock').send()).body).toEqual([res.body]);
    expect(await reconcileLedger(db)).toEqual([]);
  });

  it('shows costs only to users who may see them', async () => {
    await post([row({})]);
    const lots = (await as(app, cashier, 'get', `/products/${productId}/stock`)).body.lots;
    expect(lots).toEqual([expect.objectContaining({ quantity: 300, unitCost: null })]);
  });

  it('does not count expired, blocked or quarantined stock as sellable', async () => {
    await post([row({}), row({ batch_no: 'OLD1', expiry: '01/2020', location: 'Quarantine' }, 3)]);
    await sql`UPDATE batch SET status = 'blocked' WHERE batch_no = 'AM2301'`.execute(owner.db);
    await post([row({ batch_no: 'GOOD', quantity: '1' })]);
    const stock = (await as(app, cashier, 'get', `/products/${productId}/stock`)).body;
    expect(stock).toMatchObject({ onHand: 700, sellable: 100 });
    expect(stock.lots[0]).toMatchObject({ batchNo: 'OLD1', expiryDate: '2020-01-31' });
  });

  it('checks every row and posts nothing while any row has an error', async () => {
    const soon = addDays(today(), 30);
    const rows = [
      row({ product_code: 'NOPE' }),
      row({ product_code: '', barcode: '' }, 3),
      row({ unit: 'Carton' }, 4),
      row({ quantity: '0', unit_cost: '1.23456' }, 5),
      row({ batch_no: 'bad batch!', expiry: '31/02/2030' }, 6),
      row({ expiry: '2020-01-01' }, 7),
      row({ mfg_date: '2031-01-01' }, 8),
      row({ location: 'Roof' }, 9),
      row({ quantity: '', batch_no: '', expiry: '', unit_cost: '' }, 10),
      row({ quantity: '99999999' }, 11),
      row({ batch_no: 'SOON', expiry: soon }, 12),
      row({ batch_no: 'SOON', expiry: soon }, 13),
    ].map((r) => (r.batch_no === 'am2301' ? { ...r, batch_no: `B${r.row}` } : r));
    const report = (await check(rows)).body;
    const found = report.issues.map((i: { row: number; column: string; code: string }) => [i.row, i.column, i.code]);
    expect(found).toEqual(
      expect.arrayContaining([
        [2, 'product_code', 'not_found'],
        [3, 'product_code', 'product_required'],
        [4, 'unit', 'not_found'],
        [5, 'quantity', 'invalid'],
        [5, 'unit_cost', 'invalid'],
        [6, 'batch_no', 'invalid'],
        [6, 'expiry', 'invalid'],
        [7, 'expiry', 'expired_sellable'],
        [8, 'mfg_date', 'invalid'],
        [9, 'location', 'not_found'],
        [10, 'quantity', 'required'],
        [10, 'batch_no', 'required'],
        [10, 'expiry', 'required'],
        [10, 'unit_cost', 'required'],
        [11, 'quantity', 'invalid'],
        [12, 'expiry', 'expires_soon'],
        [13, 'batch_no', 'duplicate_row'],
      ]),
    );
    expect(report).toMatchObject({ rows: 12, rowsWithErrors: 10, rowsWithWarnings: 2 });

    const res = await post(rows);
    expect(res.status).toBe(422);
    expect(res.body.error).toMatchObject({ code: 'IMPORT_NOT_VALID', details: { report } });
    expect(await db.selectFrom('stock_movement').select('id').execute()).toEqual([]);
    expect(await db.selectFrom('opening_stock').select('id').execute()).toEqual([]);
  });

  it('warns, but posts, when the branch already holds stock of the product', async () => {
    await post([row({})]);
    const again = [row({ batch_no: 'AM2399' })];
    expect((await check(again)).body.issues).toEqual([
      expect.objectContaining({ code: 'has_stock', severity: 'warning', column: 'product_code' }),
    ]);
    const second = await post(again);
    expect(second.status).toBe(201);
    expect(second.body.number).toMatch(/-000002$/);
  });

  it('refuses a barcode of another product than the code, and an inactive product', async () => {
    const other = (
      await as(app, manager, 'post', '/products').send({
        brandName: 'Other',
        categoryId: (await db.selectFrom('product').select('category_id').executeTakeFirstOrThrow()).category_id,
        productClass: 'otc',
      })
    ).body as { id: string; internalCode: string };
    await as(app, manager, 'post', `/products/${other.id}/units`).send({ nameEn: 'Tablet', factor: 1 });
    await sql`UPDATE product SET is_active = false WHERE id = ${productId}`.execute(owner.db);
    const issues = (await check([row({}), row({ product_code: other.internalCode, barcode: BOX_BARCODE }, 3)])).body
      .issues;
    expect(issues.map((i: { row: number; column: string; code: string }) => [i.row, i.column, i.code])).toEqual(
      expect.arrayContaining([
        [2, 'product_code', 'inactive'],
        [3, 'barcode', 'invalid'],
      ]),
    );
  });

  it('needs inventory.adjust to check or post, and lets stock reports list the documents', async () => {
    expect((await check([row({})], cashier)).status).toBe(403);
    expect((await post([row({})], cashier)).status).toBe(403);
    expect((await as(app, cashier, 'get', '/opening-stock').send()).status).toBe(403);
    expect((await check([row({})], manager)).status).toBe(200);
  });
});

describe('stock ledger', () => {
  const receive = (quantity: number, locationId = locations.sellable) =>
    withTransaction(db, (tx) =>
      receiveStock(tx, {
        branchId,
        businessDate: today(),
        docType: 'GRN',
        docId: '00000000-0000-7000-8000-000000000001',
        source: 'receipt',
        movementType: 'receipt',
        userId: keeperId,
        lines: [
          {
            productId,
            batchNo: 'L1',
            expiry: { date: '2030-12-31', precision: 'month' },
            mfgDate: null,
            locationId,
            baseQuantity: quantity,
            unitCost: '2.5000',
          },
        ],
      }),
    );
  const move = (lotId: string, qtyDelta: number, locationId = locations.sellable, branch = branchId) =>
    withTransaction(db, (tx) =>
      postMovements(
        tx,
        [
          {
            branchId: branch,
            lotId,
            locationId,
            qtyDelta,
            movementType: 'sale',
            unitCost: '2.5000',
            docType: 'SAL',
            docId: '00000000-0000-7000-8000-000000000002',
            docLineId: null,
            businessDate: today(),
          },
        ],
        keeperId,
      ),
    );
  const balance = async (lotId: string) =>
    (await db.selectFrom('stock_balance').select('qty_on_hand').where('lot_id', '=', lotId).executeTakeFirst())
      ?.qty_on_hand;

  it('keeps the balance equal to the sum of the movements', async () => {
    const [lotId] = (await receive(50)) as [string];
    await move(lotId, -20);
    await move(lotId, -30);
    expect(await balance(lotId)).toBe(0);
    expect(await reconcileLedger(db)).toEqual([]);
  });

  it('never goes below zero: the whole movement fails with INSUFFICIENT_STOCK', async () => {
    const [lotId] = (await receive(5)) as [string];
    await expect(move(lotId, -6)).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
    expect(await balance(lotId)).toBe(5);
    expect(await db.selectFrom('stock_movement').select('id').execute()).toHaveLength(1);
  });

  it("refuses a movement into another branch's location", async () => {
    const [lotId] = (await receive(5)) as [string];
    const other = await owner.db
      .insertInto('branch')
      .values({ code: 'B02', name_en: 'Second', name_am: 'ሁለተኛ' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const elsewhere = await owner.db
      .insertInto('location')
      .values({ branch_id: other.id, name_en: 'Shop', name_am: 'ሱቅ', kind: 'sellable' })
      .returning('id')
      .executeTakeFirstOrThrow();
    expect(await pgErrorCode(move(lotId, 1, elsewhere.id))).toBe('23514');
    expect(await pgErrorCode(move(lotId, 1, elsewhere.id, other.id))).toBe('23514');
  });

  it('cannot be changed: the API user has no grant, and the triggers refuse even the owner', async () => {
    const [lotId] = (await receive(5)) as [string];
    expect(await pgErrorCode(sql`UPDATE stock_movement SET qty_delta = 50`.execute(db))).toBe('42501');
    expect(await pgErrorCode(sql`DELETE FROM stock_movement`.execute(db))).toBe('42501');
    expect(await pgErrorCode(sql`UPDATE stock_balance SET qty_on_hand = 50`.execute(db))).toBe('42501');
    expect(
      await pgErrorCode(
        sql`INSERT INTO stock_balance (lot_id, location_id, branch_id, qty_on_hand)
            VALUES (${lotId}, ${locations.store}, ${branchId}, 9)`.execute(db),
      ),
    ).toBe('42501');
    expect(await pgErrorCode(sql`UPDATE lot SET unit_cost = 0`.execute(db))).toBe('42501');
    expect(await pgErrorCode(sql`DELETE FROM batch`.execute(db))).toBe('42501');
    expect(await pgErrorCode(sql`UPDATE stock_movement SET qty_delta = 50`.execute(owner.db))).toBe('23001');
    expect(await pgErrorCode(sql`DELETE FROM stock_movement`.execute(owner.db))).toBe('23001');
    expect(await pgErrorCode(sql`UPDATE lot SET unit_cost = 0`.execute(owner.db))).toBe('23001');
    expect(await pgErrorCode(sql`UPDATE batch SET batch_no = 'X'`.execute(owner.db))).toBe('23001');
    // A batch's status may change (blocking, recalls); its identity may not.
    await sql`UPDATE batch SET status = 'recalled'`.execute(db);
    expect(await balance(lotId)).toBe(5);
  });

  it('reports a balance that does not match its movements', async () => {
    const [lotId] = (await receive(5)) as [string];
    await sql`UPDATE stock_balance SET qty_on_hand = 7 WHERE lot_id = ${lotId}`.execute(owner.db);
    expect(await reconcileLedger(db)).toEqual([{ lotId, locationId: locations.sellable, ledger: 5, balance: 7 }]);
    await sql`UPDATE stock_balance SET qty_on_hand = 5 WHERE lot_id = ${lotId}`.execute(owner.db);
  });

  it('answers 404 for stock of a product that does not exist', async () => {
    const res = await as(app, cashier, 'get', '/products/00000000-0000-7000-8000-000000000009/stock');
    expect(res.status).toBe(404);
  });
});
