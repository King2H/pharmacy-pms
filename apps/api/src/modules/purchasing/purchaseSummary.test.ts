import { addDays, businessDate, Money, type PurchaseSummary } from '@pms/shared';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { postMovements } from '../inventory/index.js';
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
let quarantineId: string;
let buyer: Signed;
let auditor: Signed;
let cashier: Signed;
let epi: string;
let addis: string;
let amoxil: { id: string; box: string };
let panadol: { id: string; box: string };

const today = () => businessDate(new Date());

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  branchId = setup.branch.id;
  sellableId = setup.locations.find((l) => l.kind === 'sellable')!.id;
  quarantineId = setup.locations.find((l) => l.kind === 'quarantine')!.id;
  app = createApp({ db });
  await addStaff(db, 'buyer', { branchIds: [branchId], permissions: ['purchasing.manage', 'catalog.manage'] });
  buyer = await signIn(app, 'buyer');
  await addStaff(db, 'auditor', { branchIds: [branchId], roles: ['auditor'] });
  auditor = await signIn(app, 'auditor');
  await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
  cashier = await signIn(app, 'cashier');
  epi = (await as(app, buyer, 'post', '/suppliers').send({ name: 'Ethio Pharma Import' })).body.id;
  addis = (await as(app, buyer, 'post', '/suppliers').send({ name: 'Addis Med Supply' })).body.id;
  const categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  const product = async (brandName: string) => {
    const id = (await as(app, buyer, 'post', '/products').send({ brandName, categoryId, productClass: 'rx' })).body.id;
    await as(app, buyer, 'post', `/products/${id}/units`).send({ nameEn: 'Capsule', factor: 1 });
    const box = (await as(app, buyer, 'post', `/products/${id}/units`).send({ nameEn: 'Box', factor: 100 })).body.id;
    return { id, box };
  };
  amoxil = await product('Amoxil 500');
  panadol = await product('Panadol');
});

let batch = 0;
/** A receipt of boxes, posted unless `draft`; the lot of each line. */
async function receive(
  supplierId: string,
  lines: { box: string; paidQty: number; bonusQty?: number; unitCost: string }[],
  draft = false,
): Promise<string[]> {
  const created = await as(app, buyer, 'post', '/goods-receipts').send({
    supplierId,
    supplierInvoiceNo: `INV-${++batch}`,
    invoiceDate: today(),
    lines: lines.map((line) => ({
      productUnitId: line.box,
      batchNo: `B${++batch}`,
      expiry: addDays(today(), 730),
      paidQty: line.paidQty,
      bonusQty: line.bonusQty ?? 0,
      unitCost: line.unitCost,
      locationId: sellableId,
    })),
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  if (draft) return [];
  const posted = await as(app, buyer, 'post', `/goods-receipts/${created.body.id}/post`).send({
    confirmWarnings: true,
  });
  expect(posted.status, JSON.stringify(posted.body)).toBe(200);
  const lots = await db
    .selectFrom('goods_receipt_line')
    .select('lot_id')
    .where('goods_receipt_id', '=', created.body.id)
    .orderBy('line_no')
    .execute();
  return lots.map((l) => l.lot_id as string);
}

/** Moves capsules of a lot to Quarantine and returns them to the supplier. */
async function giveBack(supplierId: string, lotId: string, quantity: number, unitCost: string) {
  await withTransaction(db, (tx) =>
    postMovements(
      tx,
      [
        { lotId, locationId: sellableId, qtyDelta: -quantity, movementType: 'transfer_out' as const },
        { lotId, locationId: quarantineId, qtyDelta: quantity, movementType: 'transfer_in' as const },
      ].map((m) => ({
        ...m,
        branchId,
        unitCost,
        docType: 'TRF',
        docId: '00000000-0000-7000-8000-000000000009',
        docLineId: null,
        businessDate: today(),
      })),
      null,
    ),
  );
  const sent = await as(app, buyer, 'post', '/supplier-returns').send({
    supplierId,
    reason: 'expired',
    lines: [{ lotId, locationId: quarantineId, quantity }],
  });
  expect(sent.status, JSON.stringify(sent.body)).toBe(201);
}

const summary = async (by: 'supplier' | 'product', who: Signed = buyer, from = today(), to = today()) => {
  const response = await as(app, who, 'get', '/purchase-summary').query({ from, to, by });
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body as PurchaseSummary;
};

/** Base units the ledger shows for a kind of document at the branch in the period. */
async function ledger(docType: string, from = today(), to = today()): Promise<number> {
  const { rows } = await sql<{ qty: number }>`
    SELECT coalesce(sum(qty_delta), 0)::int AS qty FROM stock_movement
     WHERE branch_id = ${branchId} AND doc_type = ${docType}
       AND business_date BETWEEN ${from}::date AND ${to}::date`.execute(owner.db);
  return rows[0]!.qty;
}

async function aMonthsBuying() {
  // Ethio: one receipt of both products; Addis: one of Amoxil with a bonus; a draft that does not count.
  const [amoxilLot] = await receive(epi, [
    { box: amoxil.box, paidQty: 10, unitCost: '450' },
    { box: panadol.box, paidQty: 2, unitCost: '120' },
  ]);
  await receive(addis, [{ box: amoxil.box, paidQty: 10, bonusQty: 2, unitCost: '500' }]);
  await receive(epi, [{ box: amoxil.box, paidQty: 99, unitCost: '1' }], true);
  // 150 capsules of the Ethio Amoxil go back at 4.50.
  await giveBack(epi, amoxilLot!, 150, '4.5000');
}

describe('purchases summary', () => {
  it('sums a period by supplier, largest net first, with what went back to each', async () => {
    await aMonthsBuying();
    const bySupplier = await summary('supplier');
    expect(bySupplier.rows.map((r) => [r.name, r.receipts, r.paidTotal, r.returnedValue, r.netTotal])).toEqual([
      ['Addis Med Supply', 1, '5000.00', '0.00', '5000.00'],
      ['Ethio Pharma Import', 1, '4740.00', '675.00', '4065.00'],
    ]);
    expect(bySupplier.rows[1]).toMatchObject({
      paidBaseUnits: 1200,
      bonusBaseUnits: 0,
      returns: 1,
      returnedBaseUnits: 150,
    });
    expect(bySupplier.totals).toEqual({
      receipts: 2,
      paidBaseUnits: 2200,
      bonusBaseUnits: 200,
      paidTotal: '9740.00',
      returns: 1,
      returnedBaseUnits: 150,
      returnedValue: '675.00',
      netTotal: '9065.00',
    });
  });

  it('sums the same period by product, and a receipt of two products counts once in the totals', async () => {
    await aMonthsBuying();
    const byProduct = await summary('product', auditor);
    expect(byProduct.rows.map((r) => [r.name, r.receipts, r.paidBaseUnits, r.bonusBaseUnits, r.netTotal])).toEqual([
      ['Amoxil 500', 2, 2000, 200, '8825.00'],
      ['Panadol', 1, 200, 0, '240.00'],
    ]);
    expect(byProduct.rows.reduce((n, r) => n + r.receipts, 0)).toBe(3);
    expect(byProduct.totals).toEqual((await summary('supplier')).totals);
  });

  it('agrees with purchase history, the ledger and the supplier returns', async () => {
    await aMonthsBuying();
    const { totals, rows } = await summary('supplier');
    const history = await as(app, buyer, 'get', '/purchase-history').query({ from: today(), to: today() });
    expect(totals.paidTotal).toBe(history.body.paidTotal);
    expect(totals.paidBaseUnits + totals.bonusBaseUnits).toBe(await ledger('GRN'));
    expect(-totals.returnedBaseUnits).toBe(await ledger('SUR'));
    const returned = await db.selectFrom('supplier_return').select('value').where('branch_id', '=', branchId).execute();
    expect(Money.sum(returned.map((r) => Money.of(r.value))).toFixed(2)).toBe(totals.returnedValue);
    expect(Money.sum(rows.map((r) => Money.of(r.netTotal))).toFixed(2)).toBe(totals.netTotal);
  });

  it('reads only the period asked for, and only for those who see purchases', async () => {
    await aMonthsBuying();
    const before = await summary('supplier', buyer, addDays(today(), -30), addDays(today(), -1));
    expect(before.rows).toEqual([]);
    expect(before.totals).toMatchObject({ receipts: 0, paidTotal: '0.00', netTotal: '0.00' });
    expect((await as(app, cashier, 'get', '/purchase-summary').query({ from: today(), to: today() })).status).toBe(403);
    const backwards = await as(app, buyer, 'get', '/purchase-summary').query({
      from: today(),
      to: addDays(today(), -1),
    });
    expect(backwards.status).toBe(400);
  });
});
