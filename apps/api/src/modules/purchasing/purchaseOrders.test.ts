import { businessDate } from '@pms/shared';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import { openTestDatabases, pgErrorCode, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { receiveStock } from '../inventory/index.js';
import { setupInstallation } from '../organization/organization.service.js';

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let branchId: string;
let sellableId: string;
let buyer: Signed;
let buyerId: string;
let finance: Signed;
let cashier: Signed;
let supplierId: string;
let productId: string;
let units: { tablet: string; box: string };
let mark: string;

const today = () => businessDate(new Date());
const year = () => today().slice(0, 4);

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  branchId = setup.branch.id;
  sellableId = setup.locations.find((l) => l.kind === 'sellable')!.id;
  app = createApp({ db });
  buyerId = await addStaff(db, 'buyer', {
    branchIds: [branchId],
    permissions: ['purchasing.manage', 'catalog.manage'],
  });
  buyer = await signIn(app, 'buyer');
  await addStaff(db, 'finance', { branchIds: [branchId], permissions: ['finance.manage'] });
  finance = await signIn(app, 'finance');
  await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
  cashier = await signIn(app, 'cashier');
  supplierId = (await as(app, buyer, 'post', '/suppliers').send({ name: 'Ethio Pharma Import', tin: '0012345678' }))
    .body.id;
  const categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  productId = (
    await as(app, buyer, 'post', '/products').send({ brandName: 'Amoxil 500', categoryId, productClass: 'rx' })
  ).body.id;
  const add = async (body: Record<string, unknown>) =>
    ((await as(app, buyer, 'post', `/products/${productId}/units`).send(body)).body as { id: string }).id;
  units = {
    tablet: await add({ nameEn: 'Capsule', factor: 1, isPurchasable: false }),
    box: await add({ nameEn: 'Box', factor: 100 }),
  };
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

const draft = (overrides: Record<string, unknown> = {}) =>
  as(app, buyer, 'post', '/purchase-orders').send({
    supplierId,
    notes: ' Deliver to the back door ',
    lines: [{ productUnitId: units.box, quantity: 5, estUnitCost: '450.125' }],
    ...overrides,
  });

const auditOf = (action: string) =>
  db
    .selectFrom('audit_event')
    .select(['user_id', 'entity_id', 'data'])
    .where('seq', '>', mark)
    .where('action', '=', action)
    .orderBy('seq')
    .execute();

describe('purchase orders', () => {
  it('starts a numbered draft with its lines and the letterhead the printed order needs, audited', async () => {
    const res = await draft();
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({
      number: `B01-PO-${year()}-000001`,
      status: 'draft',
      branch: { id: branchId, code: 'B01', nameEn: 'Main branch' },
      buyer: { nameEn: 'Test Pharmacy', tin: null },
      supplier: { id: supplierId, name: 'Ethio Pharma Import', tin: '0012345678' },
      orderDate: today(),
      expectedDate: null,
      notes: 'Deliver to the back door',
      cancelReason: null,
      estTotal: '2250.63',
      sentAt: null,
    });
    expect(res.body.lines).toEqual([
      {
        id: expect.any(String),
        lineNo: 1,
        productId,
        internalCode: expect.any(String),
        brandName: 'Amoxil 500',
        productUnitId: units.box,
        unitNameEn: 'Box',
        unitNameAm: null,
        factor: 100,
        quantity: 5,
        estUnitCost: '450.1250',
        estLineTotal: '2250.63',
        receivedBaseQty: 0,
      },
    ]);
    expect(await auditOf('purchase_order.created')).toEqual([
      {
        user_id: buyerId,
        entity_id: res.body.id,
        data: { number: res.body.number, supplierId, lines: 1 },
      },
    ]);
    const list = await as(app, finance, 'get', '/purchase-orders');
    expect(list.body).toEqual({
      orders: [
        {
          id: res.body.id,
          number: res.body.number,
          status: 'draft',
          supplier: { id: supplierId, code: 'S00001', name: 'Ethio Pharma Import' },
          orderDate: today(),
          expectedDate: null,
          lines: 1,
          estTotal: '2250.63',
        },
      ],
      total: 1,
    });
    expect((await as(app, finance, 'get', `/purchase-orders/${res.body.id}`)).body).toEqual(res.body);
  });

  it('replaces a draft as a whole while it is a draft', async () => {
    const { id } = (await draft()).body;
    const res = await as(app, buyer, 'put', `/purchase-orders/${id}`).send({
      supplierId,
      expectedDate: '2099-01-15',
      lines: [{ productUnitId: units.box, quantity: 2 }],
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({ expectedDate: '2099-01-15', notes: null, estTotal: '0.00' });
    expect(res.body.lines).toEqual([expect.objectContaining({ quantity: 2, estUnitCost: null, estLineTotal: null })]);
    expect(await auditOf('purchase_order.updated')).toHaveLength(1);
  });

  it('refuses an inactive supplier, a unit that is not purchased, a repeated unit and a past expected date', async () => {
    const issue = async (body: Record<string, unknown>) => {
      const res = await draft(body);
      expect(res.status).toBe(400);
      return res.body.error.details.issues[0].path;
    };
    expect(await issue({ lines: [{ productUnitId: units.tablet, quantity: 1 }] })).toEqual([
      'body',
      'lines',
      0,
      'productUnitId',
    ]);
    expect(
      await issue({
        lines: [
          { productUnitId: units.box, quantity: 1 },
          { productUnitId: units.box, quantity: 2 },
        ],
      }),
    ).toEqual(['body', 'lines', 1, 'productUnitId']);
    expect(await issue({ expectedDate: '2020-01-01' })).toEqual(['body', 'expectedDate']);
    await as(app, buyer, 'patch', `/suppliers/${supplierId}`).send({ isActive: false });
    expect(await issue({})).toEqual(['body', 'supplierId']);
    expect(await db.selectFrom('purchase_order').select('id').execute()).toEqual([]);
  });

  it('sends a draft with lines; afterwards it never changes, not even by the database owner', async () => {
    const empty = (await draft({ lines: [] })).body;
    expect((await as(app, buyer, 'post', `/purchase-orders/${empty.id}/send`)).status).toBe(400);

    const { id } = (await draft()).body;
    const sent = await as(app, buyer, 'post', `/purchase-orders/${id}/send`);
    expect(sent.status).toBe(200);
    expect(sent.body).toMatchObject({ status: 'sent', sentAt: expect.any(String) });
    expect(await auditOf('purchase_order.sent')).toEqual([
      expect.objectContaining({ data: { number: sent.body.number, supplierId, estTotal: '2250.63' } }),
    ]);

    const again = await as(app, buyer, 'put', `/purchase-orders/${id}`).send({ supplierId, lines: [] });
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'PURCHASE_ORDER_STATUS', details: { status: 'sent' } });
    expect((await as(app, buyer, 'post', `/purchase-orders/${id}/send`)).status).toBe(409);
    expect(
      await pgErrorCode(
        sql`UPDATE purchase_order_line SET quantity = 50 WHERE purchase_order_id = ${id}`.execute(owner.db),
      ),
    ).toBe('23001');
    expect(
      await pgErrorCode(sql`DELETE FROM purchase_order_line WHERE purchase_order_id = ${id}`.execute(owner.db)),
    ).toBe('23001');
    // Receiving (#53) still records what came.
    await sql`UPDATE purchase_order_line SET received_base_qty = 100 WHERE purchase_order_id = ${id}`.execute(db);
    expect(await pgErrorCode(sql`DELETE FROM purchase_order`.execute(db))).toBe('42501');
  });

  it('cancels a draft or a sent order with a reason, and closes only a partly received one', async () => {
    const first = (await draft()).body;
    expect((await as(app, buyer, 'post', `/purchase-orders/${first.id}/cancel`).send({ reason: ' ' })).status).toBe(
      400,
    );
    const cancelled = await as(app, buyer, 'post', `/purchase-orders/${first.id}/cancel`).send({
      reason: 'Supplier out of stock',
    });
    expect(cancelled.body).toMatchObject({ status: 'cancelled', cancelReason: 'Supplier out of stock' });
    expect((await as(app, buyer, 'post', `/purchase-orders/${first.id}/cancel`).send({ reason: 'x' })).status).toBe(
      409,
    );

    const second = (await draft()).body;
    await as(app, buyer, 'post', `/purchase-orders/${second.id}/send`);
    expect((await as(app, buyer, 'post', `/purchase-orders/${second.id}/close`)).status).toBe(409);
    await sql`UPDATE purchase_order SET status = 'partially_received' WHERE id = ${second.id}`.execute(db);
    expect((await as(app, buyer, 'post', `/purchase-orders/${second.id}/cancel`).send({ reason: 'Late' })).status).toBe(
      409,
    );
    const closed = await as(app, buyer, 'post', `/purchase-orders/${second.id}/close`);
    expect(closed.body).toMatchObject({ status: 'closed', closedAt: expect.any(String) });
    expect(await auditOf('purchase_order.closed')).toHaveLength(1);

    expect((await as(app, finance, 'get', '/purchase-orders')).body.total).toBe(0);
    expect((await as(app, finance, 'get', '/purchase-orders?status=all')).body.total).toBe(2);
    expect((await as(app, finance, 'get', '/purchase-orders?status=cancelled')).body.orders).toEqual([
      expect.objectContaining({ id: first.id }),
    ]);
  });

  it("does not show or change another branch's order", async () => {
    const { id } = (await draft()).body;
    const other = await owner.db
      .insertInto('branch')
      .values({ code: 'B02', name_en: 'Second', name_am: 'ሁለተኛ' })
      .returning('id')
      .executeTakeFirstOrThrow();
    await sql`UPDATE purchase_order SET branch_id = ${other.id} WHERE id = ${id}`.execute(owner.db);
    expect((await as(app, buyer, 'get', `/purchase-orders/${id}`)).status).toBe(404);
    expect((await as(app, buyer, 'post', `/purchase-orders/${id}/send`)).status).toBe(404);
    expect((await as(app, buyer, 'get', '/purchase-orders')).body.total).toBe(0);
  });

  it('lets finance read and only purchasing change; others see nothing', async () => {
    const { id } = (await draft()).body;
    expect((await as(app, finance, 'post', '/purchase-orders').send({ supplierId, lines: [] })).status).toBe(403);
    expect((await as(app, finance, 'post', `/purchase-orders/${id}/send`)).status).toBe(403);
    expect((await as(app, finance, 'get', '/purchase-orders/suggestions')).status).toBe(403);
    expect((await as(app, cashier, 'get', '/purchase-orders')).status).toBe(403);
    expect((await as(app, cashier, 'get', `/purchase-orders/${id}`)).status).toBe(403);
  });
});

describe('reorder suggestions', () => {
  const setLevel = (reorderLevel: number, reorderQty: number | null = null) =>
    as(app, buyer, 'put', `/products/${productId}/stock-level`).send({ minStock: 0, reorderLevel, reorderQty });
  const stock = (baseQuantity: number, expiry = '2030-12-31') =>
    withTransaction(db, (tx) =>
      receiveStock(tx, {
        branchId,
        businessDate: today(),
        docType: 'OPN',
        docId: '00000000-0000-7000-8000-000000000001',
        source: 'opening',
        movementType: 'opening',
        userId: buyerId,
        lines: [
          {
            productId,
            batchNo: `B${expiry.slice(0, 4)}`,
            expiry: { date: expiry, precision: 'day' },
            mfgDate: null,
            locationId: sellableId,
            baseQuantity,
            unitCost: '4.5',
          },
        ],
      }),
    );
  const suggestions = async () => (await as(app, buyer, 'get', '/purchase-orders/suggestions')).body;

  it('suggests products at or below their reorder level, in whole purchase units, up to twice the level', async () => {
    expect(await suggestions()).toEqual([]);
    await setLevel(50);
    await stock(20);
    await stock(500, '2020-01-31'); // expired: not counted
    expect(await suggestions()).toEqual([
      {
        productId,
        internalCode: expect.any(String),
        brandName: 'Amoxil 500',
        onHand: 20,
        onOrder: 0,
        reorderLevel: 50,
        productUnitId: units.box,
        unitNameEn: 'Box',
        unitNameAm: null,
        factor: 100,
        quantity: 1,
      },
    ]);
    await setLevel(50, 250);
    expect((await suggestions())[0].quantity).toBe(3);
  });

  it('counts what is already on sent orders', async () => {
    await setLevel(50);
    const { id } = (await draft({ lines: [{ productUnitId: units.box, quantity: 1 }] })).body;
    expect(await suggestions()).toHaveLength(1);
    await as(app, buyer, 'post', `/purchase-orders/${id}/send`);
    expect(await suggestions()).toEqual([]);
  });
});
