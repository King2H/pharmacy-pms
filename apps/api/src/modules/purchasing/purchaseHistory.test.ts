import { addDays, businessDate } from '@pms/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { setupInstallation } from '../organization/organization.service.js';
import { writeSetting } from '../settings/settings.service.js';

const { app: database, owner } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let sellableId: string;
let buyer: Signed;
let auditor: Signed;
let cashier: Signed;
let epi: string;
let addis: string;
let productId: string;
let boxId: string;
let otherBoxId: string;

const today = () => businessDate(new Date());

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  const branchId = setup.branch.id;
  sellableId = setup.locations.find((l) => l.kind === 'sellable')!.id;
  app = createApp({ db });
  await addStaff(db, 'buyer', { branchIds: [branchId], permissions: ['purchasing.manage', 'catalog.manage'] });
  buyer = await signIn(app, 'buyer');
  await addStaff(db, 'auditor', { branchIds: [branchId], roles: ['auditor'] });
  auditor = await signIn(app, 'auditor');
  await addStaff(db, 'cashier', { branchIds: [branchId], permissions: ['pos.sell'] });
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
  ({ id: productId, box: boxId } = await product('Amoxil 500'));
  otherBoxId = (await product('Panadol')).box;
});

let batch = 0;
/** A receipt of boxes; posted unless `draft`. */
async function receive(
  supplierId: string,
  lines: { unit?: string; paidQty: number; bonusQty?: number; unitCost: string }[],
  draft = false,
): Promise<string> {
  const created = await as(app, buyer, 'post', '/goods-receipts').send({
    supplierId,
    supplierInvoiceNo: `INV-${++batch}`,
    invoiceDate: today(),
    lines: lines.map((line) => ({
      productUnitId: line.unit ?? boxId,
      batchNo: `B${++batch}`,
      expiry: addDays(today(), 730),
      paidQty: line.paidQty,
      bonusQty: line.bonusQty ?? 0,
      unitCost: line.unitCost,
      locationId: sellableId,
    })),
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  if (!draft) {
    const posted = await as(app, buyer, 'post', `/goods-receipts/${created.body.id}/post`).send({
      confirmWarnings: true,
    });
    expect(posted.status, JSON.stringify(posted.body)).toBe(200);
  }
  return created.body.id;
}

const history = async (query: Record<string, string | number> = {}, who: Signed = buyer) => {
  const response = await as(app, who, 'get', '/purchase-history').query(query);
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body;
};

async function threeReceipts() {
  await receive(epi, [{ paidQty: 10, unitCost: '450' }]);
  // Bonus dilutes by default: 10 paid + 10 free at 500 a box is 2.50 a capsule.
  await receive(addis, [
    { paidQty: 10, bonusQty: 10, unitCost: '500' },
    { unit: otherBoxId, paidQty: 2, unitCost: '120' },
  ]);
  await writeSetting(db, {
    key: 'purchasing.bonus_dilutes_cost',
    value: false,
    branchId: null,
    actor: { userId: null, branchId: null, ip: null },
  });
  // Kept apart, the bonus is a lot at no cost and the paid boxes keep theirs.
  await receive(epi, [{ paidQty: 10, bonusQty: 5, unitCost: '480' }]);
  // Bonus only: no cost to learn from.
  await receive(epi, [{ paidQty: 0, bonusQty: 3, unitCost: '0' }]);
  await receive(epi, [{ paidQty: 99, unitCost: '1' }], true);
}

describe('purchase history', () => {
  it('lists posted receipt lines, newest first, with the cost of one base unit', async () => {
    await threeReceipts();
    const all = await history();
    expect(all.total).toBe(5);
    expect(all.paidTotal).toBe('14540.00');
    expect(
      all.lines.map((l: { product: { brandName: string }; supplier: { name: string }; baseUnitCost: string }) => [
        l.product.brandName,
        l.supplier.name,
        l.baseUnitCost,
      ]),
    ).toEqual([
      ['Amoxil 500', 'Ethio Pharma Import', '0.0000'],
      ['Amoxil 500', 'Ethio Pharma Import', '4.8000'],
      ['Amoxil 500', 'Addis Med Supply', '2.5000'],
      ['Panadol', 'Addis Med Supply', '1.2000'],
      ['Amoxil 500', 'Ethio Pharma Import', '4.5000'],
    ]);
    expect(all.lines[1]).toMatchObject({
      unit: { id: boxId, nameEn: 'Box', factor: 100 },
      paidQty: 10,
      bonusQty: 5,
      unitCost: '480.0000',
      lineTotal: '4800.00',
      postedDate: today(),
    });
  });

  it('filters by product, supplier and period, a page at a time', async () => {
    await threeReceipts();
    const byProduct = await history({ productId });
    expect(byProduct.total).toBe(4);
    expect(byProduct.paidTotal).toBe('14300.00');
    const bySupplier = await history({ supplierId: addis });
    expect(bySupplier.lines.map((l: { lineTotal: string }) => l.lineTotal)).toEqual(['5000.00', '240.00']);
    expect((await history({ productId, supplierId: addis })).total).toBe(1);
    expect((await history({ from: addDays(today(), 1) })).total).toBe(0);
    expect((await history({ from: today(), to: today() })).total).toBe(5);
    const page = await history({ pageSize: 2, page: 2 });
    expect(page.total).toBe(5);
    expect(page.lines.map((l: { lineTotal: string }) => l.lineTotal)).toEqual(['5000.00', '240.00']);
    const wrong = await as(app, buyer, 'get', '/purchase-history').query({ from: today(), to: addDays(today(), -1) });
    expect(wrong.status).toBe(400);

    // Cross-check (#140): the base units bought in the period are the ledger's receipt movements in it.
    const period = await history({ from: today(), to: today(), pageSize: 200 });
    const bought = (period.lines as { paidQty: number; bonusQty: number; unit: { factor: number } }[]).reduce(
      (sum, line) => sum + (line.paidQty + line.bonusQty) * line.unit.factor,
      0,
    );
    const ledger = await db
      .selectFrom('stock_movement')
      .select((eb) => eb.fn.sum<string>('qty_delta').as('quantity'))
      .where('movement_type', '=', 'receipt')
      .where('business_date', '>=', today())
      .where('business_date', '<=', today())
      .executeTakeFirstOrThrow();
    expect(bought).toBe(Number(ledger.quantity));
  });

  it('is read by purchasing, finance and those who see costs, not by the counter', async () => {
    expect((await history({}, auditor)).total).toBe(0);
    expect((await as(app, cashier, 'get', '/purchase-history')).status).toBe(403);
    expect((await as(app, cashier, 'get', `/products/${productId}/purchase-costs`)).status).toBe(403);
  });
});

describe('last cost and cost trend', () => {
  it('follows the paid receipts of the product, newest first, each against the one before', async () => {
    const path = `/products/${productId}/purchase-costs`;
    expect((await as(app, buyer, 'get', path)).body).toEqual({
      productId,
      lastCost: null,
      lowest: null,
      highest: null,
      trend: [],
    });
    await threeReceipts();
    const costs = await as(app, auditor, 'get', path);
    expect(costs.status).toBe(200);
    expect(costs.body).toMatchObject({ lowest: '2.5000', highest: '4.8000' });
    expect(
      costs.body.trend.map((p: { supplier: { name: string }; baseUnitCost: string; changePercent: string | null }) => [
        p.supplier.name,
        p.baseUnitCost,
        p.changePercent,
      ]),
    ).toEqual([
      ['Ethio Pharma Import', '4.8000', '92.00'],
      ['Addis Med Supply', '2.5000', '-44.44'],
      ['Ethio Pharma Import', '4.5000', null],
    ]);
    expect(costs.body.lastCost).toEqual(costs.body.trend[0]);
    expect((await as(app, buyer, 'get', '/products/00000000-0000-7000-8000-000000000000/purchase-costs')).status).toBe(
      404,
    );
  });

  it('goes back twelve receipts, the oldest shown still compared with the one before it', async () => {
    for (let i = 0; i < 13; i += 1) await receive(epi, [{ paidQty: 1, unitCost: String(100 + i) }]);
    const { trend, lowest } = (await as(app, buyer, 'get', `/products/${productId}/purchase-costs`)).body;
    expect(trend).toHaveLength(12);
    expect(trend[11]).toMatchObject({ baseUnitCost: '1.0100', changePercent: '1.00' });
    expect(lowest).toBe('1.0100');
  });
});
