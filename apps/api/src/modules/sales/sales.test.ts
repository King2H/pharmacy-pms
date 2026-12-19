import { randomUUID } from 'node:crypto';
import { addDays, businessDate, Money, toEthiopian, type Sale } from '@pms/shared';
import { sql } from 'kysely';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import {
  openTestDatabases,
  paymentMethodSeed,
  pgErrorCode,
  resetBusinessData,
  setupRequest,
} from '../../tests/fixtures.js';
import { addStaff, as, signIn, STAFF_PIN, type Signed } from '../../tests/staff.js';
import { SYSTEM_ACTOR } from '../audit/index.js';
import { receiveStock, reconcileLedger } from '../inventory/index.js';
import { setupInstallation } from '../organization/organization.service.js';
import { writeSetting } from '../settings/settings.service.js';

const { app: database, owner } = openTestDatabases({ max: 8 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

let app: ReturnType<typeof createApp>;
let branchId: string;
let locations: Record<'sellable' | 'store' | 'quarantine', string>;
let manager: Signed;
let almaz: Signed;
let kebede: Signed;
let pharmacist: Signed;
let managerId: string;
let categoryId: string;
let methods: Record<string, string>;
let panadol: { id: string; tablet: string; strip: string; box: string };
let mark: string;

const today = () => businessDate(new Date());
const OPENING = '00000000-0000-7000-8000-0000000000b1';

/** A lot of `quantity` tablets expiring `days` from today, at `cost` a tablet. */
const receive = (
  productId: string,
  batchNo: string,
  quantity: number,
  days: number,
  at = locations.sellable,
  cost = '2',
) =>
  withTransaction(
    db,
    async (tx) =>
      (
        await receiveStock(tx, {
          branchId,
          businessDate: addDays(today(), -60),
          docType: 'OPN',
          docId: OPENING,
          source: 'opening',
          movementType: 'opening',
          userId: managerId,
          lines: [
            {
              productId,
              batchNo,
              expiry: { date: addDays(today(), days), precision: 'day' },
              mfgDate: null,
              locationId: at,
              baseQuantity: quantity,
              unitCost: cost,
            },
          ],
        })
      )[0] as string,
  );

/** A product with tablet, strip of 10 and box of 100 (not sold), priced 5, 45 and 400. */
const product = async (brandName: string, extra: Record<string, unknown> = {}) => {
  const res = await as(app, manager, 'post', '/products').send({
    brandName,
    categoryId,
    productClass: 'otc',
    ...extra,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const id = res.body.id as string;
  const unit = async (nameEn: string, factor: number, price: string | null, isSellable = true) => {
    const added = await as(app, manager, 'post', `/products/${id}/units`).send({ nameEn, factor, isSellable });
    if (price) await as(app, manager, 'post', `/products/${id}/units/${added.body.id}/prices`).send({ price });
    return added.body.id as string;
  };
  return {
    id,
    tablet: await unit('Tablet', 1, '5'),
    strip: await unit('Strip', 10, '45'),
    box: await unit('Box', 100, null, false),
  };
};

const drawer = async (name: string) =>
  (await as(app, manager, 'post', '/cash-drawers').send({ name })).body.id as string;
const openShift = async (who: Signed, drawerName: string) => {
  const res = await as(app, who, 'post', '/shifts').send({ drawerId: await drawer(drawerName), openingFloat: '100' });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.id as string;
};

type Line = { unitId: string; quantity: number; lot?: { lotId: string; locationId: string; reason?: string } };
type Payment = { methodId: string; amount: string; reference?: string; payer?: string; tendered?: string };
const sell = (who: Signed, lines: Line[], payments: Payment[], idempotencyKey: string = randomUUID()) =>
  as(app, who, 'post', '/sales').send({ idempotencyKey, lines, payments });
const cash = (amount: string, tendered?: string): Payment => ({
  methodId: methods.CASH!,
  amount,
  ...(tendered ? { tendered } : {}),
});

const balance = async (lotId: string, locationId = locations.sellable) =>
  (
    await db
      .selectFrom('stock_balance')
      .select('qty_on_hand')
      .where('lot_id', '=', lotId)
      .where('location_id', '=', locationId)
      .executeTakeFirst()
  )?.qty_on_hand ?? 0;
const saleCount = async () =>
  Number(
    (
      await db
        .selectFrom('sale')
        .select(sql<string>`count(*)`.as('n'))
        .executeTakeFirstOrThrow()
    ).n,
  );

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  branchId = setup.branch.id;
  locations = Object.fromEntries(setup.locations.map((l) => [l.kind, l.id])) as typeof locations;
  app = createApp({ db });
  managerId = await addStaff(db, 'manager', {
    branchIds: [branchId],
    permissions: ['day.close', 'catalog.manage', 'prices.change', 'batches.block', 'reports.all'],
  });
  manager = await signIn(app, 'manager');
  await addStaff(db, 'almaz', { branchIds: [branchId], permissions: ['pos.sell', 'shift.own'] });
  almaz = await signIn(app, 'almaz');
  await addStaff(db, 'kebede', { branchIds: [branchId], permissions: ['pos.sell', 'shift.own'] });
  kebede = await signIn(app, 'kebede');
  await addStaff(db, 'pharmacist', {
    branchIds: [branchId],
    permissions: ['pos.sell', 'shift.own', 'inventory.fefo_override', 'costs.view'],
  });
  pharmacist = await signIn(app, 'pharmacist');
  categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  methods = Object.fromEntries(
    (await db.selectFrom('payment_method').select(['code', 'id']).execute()).map((m) => [m.code, m.id]),
  );
  expect(Object.keys(methods).sort()).toEqual(paymentMethodSeed.map((m: { code: string }) => m.code).sort());
  panadol = await product('Panadol');
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

describe('completing a sale', () => {
  it('sells by FEFO in any unit, takes cash with change, and books stock, cost and cash once', async () => {
    const late = await receive(panadol.id, 'LATE', 100, 300, locations.sellable, '2.5');
    const early = await receive(panadol.id, 'EARLY', 15, 100, locations.sellable, '2');
    const shiftId = await openShift(almaz, 'Till 1');

    const res = await sell(
      almaz,
      [
        { unitId: panadol.strip, quantity: 2 },
        { unitId: panadol.tablet, quantity: 3 },
      ],
      [cash('105', '200')],
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const sale = res.body as Sale;
    expect(sale.number).toMatch(/-SAL-\d{4}-000001$/);
    expect(sale).toMatchObject({
      businessDate: today(),
      shiftId,
      subtotal: '105.00',
      taxTotal: '0.00',
      rounding: '0.00',
      total: '105.00',
      change: '95.00',
      payments: [{ method: { code: 'CASH', kind: 'cash' }, amount: '105.00', tendered: '200.00', change: '95.00' }],
    });
    // 20 tablets for the strips: the 15 expiring first, then 5 of the later lot; then 3 more of the later lot.
    expect(sale.lines.map((l) => [l.lineNo, l.quantity, l.baseQuantity, l.unitPrice, l.lineTotal])).toEqual([
      [1, 2, 20, '45.00', '90.00'],
      [2, 3, 3, '5.00', '15.00'],
    ]);
    expect(sale.lines[0]!.lots.map((lot) => [lot.batchNo, lot.quantity, lot.unitCost])).toEqual([
      ['EARLY', 15, null],
      ['LATE', 5, null],
    ]);
    expect(sale.lines[1]!.lots.map((lot) => [lot.batchNo, lot.quantity])).toEqual([['LATE', 3]]);
    expect([await balance(early), await balance(late)]).toEqual([0, 92]);

    // ADR-0016: the lots on the lines are the sale movements, and COGS is their sum.
    const movements = await db
      .selectFrom('stock_movement')
      .select(['doc_line_id', 'lot_id', 'location_id', 'qty_delta', 'unit_cost'])
      .where('doc_type', '=', 'SAL')
      .where('doc_id', '=', sale.id)
      .orderBy('doc_line_id')
      .orderBy('lot_id')
      .execute();
    const lineLots = await db
      .selectFrom('sale_line_lot')
      .select(['sale_line_id', 'lot_id', 'location_id', 'base_quantity', 'unit_cost'])
      .orderBy('sale_line_id')
      .orderBy('lot_id')
      .execute();
    expect(movements.map((m) => [m.doc_line_id, m.lot_id, m.location_id, -m.qty_delta, m.unit_cost])).toEqual(
      lineLots.map((l) => [l.sale_line_id, l.lot_id, l.location_id, l.base_quantity, l.unit_cost]),
    );
    const cogs = Money.sum(movements.map((m) => Money.of(m.unit_cost).times(-m.qty_delta)));
    expect(cogs.toFixed()).toBe('50.00'); // 15 × 2 + 8 × 2.5
    expect(await reconcileLedger(db)).toEqual([]);

    // The cash went into the shift's drawer: the manager sees it in the expected cash.
    const shift = (await as(app, manager, 'get', `/shifts/${shiftId}`)).body;
    expect(shift).toMatchObject({ cashSales: '105.00', expectedCash: '205.00', movements: [] });

    const events = await db
      .selectFrom('audit_event')
      .select(['entity_id', 'data'])
      .where('seq', '>', mark)
      .where('action', '=', 'sale.completed')
      .orderBy('seq')
      .execute();
    expect(events).toEqual([
      {
        entity_id: sale.id,
        data: expect.objectContaining({
          number: sale.number,
          total: '105.00',
          payments: [{ method: 'CASH', amount: '105.00' }],
        }),
      },
    ]);

    // Read back, with costs only for those who may see them.
    expect((await as(app, almaz, 'get', `/sales/${sale.id}`)).body).toEqual(sale);
    const costed = (await as(app, pharmacist, 'get', `/sales/${sale.id}`)).body as Sale;
    expect(costed.lines[0]!.lots.map((lot) => lot.unitCost)).toEqual(['2.0000', '2.5000']);
  });

  it('splits the payment across methods, each with the reference it needs, adding up to the total', async () => {
    await receive(panadol.id, 'A', 100, 300);
    await openShift(almaz, 'Till 1');
    const telebirr = (amount: string, reference?: string): Payment => ({
      methodId: methods.TELEBIRR!,
      amount,
      ...(reference ? { reference } : {}),
    });
    const strips = [{ unitId: panadol.strip, quantity: 3 }]; // 135

    expect((await sell(almaz, strips, [cash('35'), telebirr('100')])).body.error).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { issues: [{ path: ['body', 'payments', 1, 'reference'] }] },
    });
    expect((await sell(almaz, strips, [cash('30'), telebirr('100', 'TX-1')])).body.error).toMatchObject({
      code: 'PAYMENT_MISMATCH',
      details: { total: '135.00', paid: '130.00' },
    });
    expect((await sell(almaz, strips, [cash('35', '30'), telebirr('100', 'TX-1')])).body.error).toMatchObject({
      details: { issues: [{ path: ['body', 'payments', 0, 'tendered'] }] },
    });
    expect(
      (
        await sell(almaz, strips, [
          telebirr('135', 'TX-1'),
          { methodId: methods.BANK!, amount: '1', reference: 'B', tendered: '1' },
        ])
      ).body.error,
    ).toMatchObject({
      details: { issues: [{ path: ['body', 'payments', 1, 'tendered'] }] },
    });
    // Credit needs the customer who owes it (#93).
    expect((await sell(almaz, strips, [{ methodId: methods.CREDIT!, amount: '135' }])).body.error).toMatchObject({
      details: { issues: [{ path: ['body', 'customerId'] }] },
    });
    expect(await saleCount()).toBe(0);

    const res = await sell(almaz, strips, [cash('35', '50'), telebirr('100', 'TX-1')]);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((res.body as Sale).payments).toEqual([
      expect.objectContaining({ method: expect.objectContaining({ code: 'CASH' }), amount: '35.00', change: '15.00' }),
      expect.objectContaining({
        method: expect.objectContaining({ code: 'TELEBIRR' }),
        amount: '100.00',
        reference: 'TX-1',
        tendered: null,
      }),
    ]);
    // Only the cash share goes into the drawer, and the first sale is number 1: refused attempts took no number.
    expect((res.body as Sale).number).toMatch(/-000001$/);
    const drawerCash = await db
      .selectFrom('cash_movement')
      .select(['kind', 'amount'])
      .where('kind', '=', 'sale')
      .execute();
    expect(drawerCash).toEqual([{ kind: 'sale', amount: '35.00' }]);
  });

  it('rounds a cash total to the configured increment, as a rounding amount, and only when cash is paid', async () => {
    await writeSetting(db, { actor: SYSTEM_ACTOR, key: 'pos.cash_rounding', value: '1.00', branchId: null });
    await as(app, manager, 'post', `/products/${panadol.id}/units/${panadol.tablet}/prices`).send({ price: '4.75' });
    await receive(panadol.id, 'A', 100, 300);
    await openShift(almaz, 'Till 1');
    const tablets = [{ unitId: panadol.tablet, quantity: 3 }]; // 14.25

    const rounded = await sell(almaz, tablets, [cash('14', '20')]);
    expect(rounded.status, JSON.stringify(rounded.body)).toBe(201);
    expect(rounded.body).toMatchObject({ subtotal: '14.25', rounding: '-0.25', total: '14.00', change: '6.00' });

    const exact = await sell(almaz, tablets, [{ methodId: methods.TELEBIRR!, amount: '14.25', reference: 'TX-9' }]);
    expect(exact.body).toMatchObject({ subtotal: '14.25', rounding: '0.00', total: '14.25' });
  });

  it('keeps the VAT included in standard-rated lines under the VAT regime, and none in exempt ones', async () => {
    await owner.db.updateTable('organization').set({ tin: '0012345678' }).execute();
    await owner.db
      .insertInto('tax_regime')
      .values({ effective_from: '2001-01-01', regime: 'vat', reason: 'Registered for VAT' })
      .execute();
    const ors = await product('ORS', { taxCategory: 'exempt' });
    // Changes from tomorrow leave today's sale alone (#129).
    const tomorrow = addDays(businessDate(new Date()), 1);
    await owner.db
      .insertInto('tax_rate')
      .values({ kind: 'vat', effective_from: tomorrow, rate_percent: '20', reason: 'Later rate' })
      .execute();
    await owner.db
      .insertInto('product_tax_category')
      .values({ product_id: ors.id, effective_from: tomorrow, category: 'standard', reason: 'Later category' })
      .execute();
    await receive(panadol.id, 'A', 100, 300);
    await receive(ors.id, 'B', 100, 300);
    await openShift(almaz, 'Till 1');

    const res = await sell(
      almaz,
      [
        { unitId: panadol.strip, quantity: 1 },
        { unitId: ors.strip, quantity: 1 },
      ],
      [cash('90')],
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const sale = res.body as Sale;
    expect(sale.lines.map((l) => [l.taxCategory, l.taxRate, l.taxAmount, l.lineTotal])).toEqual([
      ['standard', '15.00', '5.87', '45.00'], // 45 × 15 / 115
      ['exempt', '0.00', '0.00', '45.00'],
    ]);
    expect(sale).toMatchObject({ subtotal: '90.00', taxTotal: '5.87', total: '90.00' });

    // The tax summary of the month adds it up by rate and category, for the tax adviser (#129).
    const [year, month] = today().split('-').map(Number);
    await addStaff(db, 'auditor', { branchIds: [branchId], permissions: ['reports.all'] });
    const auditor = await signIn(app, 'auditor');
    const summary = await as(app, auditor, 'get', '/tax/summary').query({ calendar: 'gregorian', year, month });
    expect(summary.status, JSON.stringify(summary.body)).toBe(200);
    expect(summary.body.regimes).toEqual([{ regime: 'vat', from: summary.body.from, to: summary.body.to }]);
    expect(summary.body.totals).toMatchObject({
      sales: '90.00',
      netSales: '90.00',
      outputVat: '5.87',
      turnoverTax: '0.00',
    });
    expect(summary.body.rows.find((row: { from: string }) => row.from === today())).toMatchObject({
      outputVat: '5.87',
    });
    expect(summary.body.outputVatByRate).toEqual([
      { category: 'standard', ratePercent: '15.00', sales: '45.00', vat: '5.87', returns: '0.00', returnsVat: '0.00' },
      { category: 'exempt', ratePercent: '0.00', sales: '45.00', vat: '0.00', returns: '0.00', returnsVat: '0.00' },
    ]);

    // Any range (#140): today alone gives the same figures as its month, and its sales are the sales report's.
    const day = await as(app, auditor, 'get', '/tax/summary').query({ period: 'range', from: today(), to: today() });
    expect(day.status, JSON.stringify(day.body)).toBe(200);
    expect(day.body).toMatchObject({ from: today(), to: today(), totals: summary.body.totals });
    expect(day.body.rows).toEqual([{ ...day.body.totals, from: today(), to: today() }]);
    expect(day.body.outputVatByRate).toEqual(summary.body.outputVatByRate);
    const report = await as(app, auditor, 'get', '/reports/sales').query({ from: today(), to: today(), scope: 'all' });
    expect(report.status, JSON.stringify(report.body)).toBe(200);
    expect(Money.of(report.body.totals.netSales).toFixed(2)).toBe(Money.of(day.body.totals.netSales).toFixed(2));
    const longer = await as(app, auditor, 'get', '/tax/summary').query({
      period: 'range',
      from: addDays(today(), -100),
      to: today(),
    });
    expect(longer.body.totals).toEqual(summary.body.totals);
    expect(longer.body.rows.length).toBeLessThanOrEqual(5);
    expect(longer.body.rows.at(-1).to).toBe(today());
    const backwards = await as(app, auditor, 'get', '/tax/summary').query({
      period: 'range',
      from: today(),
      to: addDays(today(), -1),
    });
    expect(backwards.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('charges no tax line under turnover tax; the summary works out the turnover tax at the dated rate', async () => {
    await receive(panadol.id, 'A', 100, 300);
    await openShift(almaz, 'Till 1');
    const res = await sell(almaz, [{ unitId: panadol.strip, quantity: 1 }], [cash('45')]);
    expect(res.body).toMatchObject({ subtotal: '45.00', taxTotal: '0.00' });
    await addStaff(db, 'auditor', { branchIds: [branchId], permissions: ['reports.all'] });
    const auditor = await signIn(app, 'auditor');
    const { year, month } = toEthiopian(today());
    const summary = await as(app, auditor, 'get', '/tax/summary').query({ year, month });
    expect(summary.body.totals).toMatchObject({ netSales: '45.00', outputVat: '0.00', turnoverTax: '0.90' });
    expect(summary.body.regimes).toEqual([{ regime: 'turnover_tax', from: summary.body.from, to: summary.body.to }]);
    expect((await as(app, almaz, 'get', '/tax/summary').query({ year, month })).body.error.code).toBe('FORBIDDEN');
  });
});

describe('what is not sold', () => {
  it('needs an open shift of the seller', async () => {
    await receive(panadol.id, 'A', 10, 300);
    const res = await sell(almaz, [{ unitId: panadol.tablet, quantity: 1 }], [cash('5')]);
    expect(res.body.error.code).toBe('SHIFT_NOT_OPEN');
    await openShift(kebede, 'Till 1');
    expect((await sell(almaz, [{ unitId: panadol.tablet, quantity: 1 }], [cash('5')])).body.error.code).toBe(
      'SHIFT_NOT_OPEN',
    );
  });

  it('refuses prescription medicines, units not sold, units without a price, and unknown units', async () => {
    const amoxil = await product('Amoxil', { productClass: 'rx' });
    await receive(amoxil.id, 'RX', 100, 300);
    await receive(panadol.id, 'A', 300, 300);
    await openShift(almaz, 'Till 1');
    const one = (unitId: string, amount = '5') =>
      sell(
        almaz,
        [
          { unitId: panadol.tablet, quantity: 1 },
          { unitId, quantity: 1 },
        ],
        [cash(amount)],
      );

    expect((await one(amoxil.tablet, '10')).body.error).toMatchObject({
      code: 'PRESCRIPTION_REQUIRED',
      details: { line: 1, productClass: 'rx' },
    });
    expect((await one(panadol.box, '405')).body.error).toMatchObject({
      code: 'UNIT_NOT_SELLABLE',
      details: { line: 1, unitId: panadol.box },
    });
    const pack = (await as(app, manager, 'post', `/products/${panadol.id}/units`).send({ nameEn: 'Pack', factor: 20 }))
      .body.id as string;
    expect((await one(pack)).body.error).toMatchObject({ code: 'PRICE_MISSING', details: { line: 1, unitId: pack } });
    expect((await one(randomUUID())).body.error).toMatchObject({ code: 'NOT_FOUND', details: { line: 1 } });
    await as(app, manager, 'patch', `/products/${panadol.id}`).send({ isActive: false });
    expect((await sell(almaz, [{ unitId: panadol.tablet, quantity: 1 }], [cash('5')])).body.error.code).toBe(
      'UNIT_NOT_SELLABLE',
    );
    expect(await saleCount()).toBe(0);
  });

  it('never sells held-back stock: expired, recalled, blocked, in Quarantine or too close to expiry', async () => {
    const expired = await receive(panadol.id, 'OLD', 5, -1);
    await receive(panadol.id, 'HELD', 5, 300, locations.quarantine);
    await receive(panadol.id, 'STORE', 5, 300, locations.store);
    const blocked = await receive(panadol.id, 'BLOCK', 5, 300);
    const batch = (await db.selectFrom('lot').select('batch_id').where('id', '=', blocked).executeTakeFirstOrThrow())
      .batch_id;
    const block = await as(app, manager, 'post', `/batches/${batch}/block`).send({ reason: 'Damaged cartons' });
    expect(block.status, JSON.stringify(block.body)).toBe(200);
    const soon = await receive(panadol.id, 'SOON', 5, 20);
    await openShift(pharmacist, 'Till 1');
    const tablets = (quantity: number, lot?: Line['lot']) =>
      sell(pharmacist, [{ unitId: panadol.tablet, quantity, ...(lot ? { lot } : {}) }], [cash(String(5 * quantity))]);

    // Only SOON may be sold, until near-expiry blocking is switched on.
    expect((await tablets(6)).body.error).toMatchObject({ code: 'INSUFFICIENT_STOCK', details: { available: 5 } });
    expect(
      (await tablets(1, { lotId: expired, locationId: locations.sellable, reason: 'In hand' })).body.error,
    ).toMatchObject({
      code: 'LOT_NOT_SELLABLE',
      details: { restriction: 'expired' },
    });
    expect(
      (await tablets(1, { lotId: blocked, locationId: locations.sellable, reason: 'In hand' })).body.error,
    ).toMatchObject({
      details: { restriction: 'blocked' },
    });
    await writeSetting(db, { actor: SYSTEM_ACTOR, key: 'expiry.sale_block_days', value: 30, branchId: null });
    expect((await tablets(1)).body.error).toMatchObject({ code: 'INSUFFICIENT_STOCK', details: { available: 0 } });
    expect(
      (await tablets(1, { lotId: soon, locationId: locations.sellable, reason: 'In hand' })).body.error,
    ).toMatchObject({
      code: 'LOT_NOT_SELLABLE',
      details: { restriction: 'near_expiry' },
    });
    expect(await saleCount()).toBe(0);
    expect(await balance(soon)).toBe(5);
  });

  it('lets only an override holder choose another lot than FEFO, with a reason kept on the line', async () => {
    await receive(panadol.id, 'FIRST', 10, 100);
    const opened = await receive(panadol.id, 'OPENED', 10, 200);
    await openShift(almaz, 'Till 1');
    await openShift(pharmacist, 'Till 2');
    const chosen = (who: Signed, reason?: string) =>
      sell(
        who,
        [
          {
            unitId: panadol.tablet,
            quantity: 2,
            lot: { lotId: opened, locationId: locations.sellable, ...(reason ? { reason } : {}) },
          },
        ],
        [cash('10')],
      );

    expect((await chosen(almaz, 'Opened strip')).body.error).toMatchObject({
      code: 'FORBIDDEN',
      details: { permission: 'inventory.fefo_override' },
    });
    expect((await chosen(pharmacist)).body.error).toMatchObject({
      details: { issues: [{ path: ['body', 'lines', 0, 'lot', 'reason'] }] },
    });
    const res = await chosen(pharmacist, ' Opened strip ');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((res.body as Sale).lines[0]).toMatchObject({
      fefoOverrideReason: 'Opened strip',
      lots: [expect.objectContaining({ batchNo: 'OPENED', quantity: 2 })],
    });
  });
});

describe('idempotency and concurrency', () => {
  it('returns the same sale for the same request, and refuses the key for another one', async () => {
    const lot = await receive(panadol.id, 'A', 10, 300);
    await openShift(almaz, 'Till 1');
    const key = randomUUID();
    const lines = [{ unitId: panadol.tablet, quantity: 2 }];

    const first = await sell(almaz, lines, [cash('10')], key);
    expect(first.status).toBe(201);
    const again = await sell(almaz, lines, [cash('10')], key);
    expect(again.status).toBe(200);
    expect(again.body).toEqual(first.body);
    expect((await sell(almaz, [{ unitId: panadol.tablet, quantity: 3 }], [cash('15')], key)).body.error).toMatchObject({
      code: 'IDEMPOTENCY_KEY_REUSED',
      details: { number: first.body.number },
    });
    expect(await saleCount()).toBe(1);
    expect(await balance(lot)).toBe(8);

    // Sent twice at once (a double click, a retry after a timeout): one sale, both answered with it.
    const twice = randomUUID();
    const both = await Promise.all([sell(almaz, lines, [cash('10')], twice), sell(almaz, lines, [cash('10')], twice)]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(both[0]!.body.id).toBe(both[1]!.body.id);
    expect(await saleCount()).toBe(2);
    expect(await balance(lot)).toBe(6);
  });

  it('sells the last unit once when two counters sell it at the same moment', async () => {
    const lot = await receive(panadol.id, 'LAST', 1, 300);
    await openShift(almaz, 'Till 1');
    await openShift(kebede, 'Till 2');
    const one = [{ unitId: panadol.tablet, quantity: 1 }];

    const results = await Promise.all([sell(almaz, one, [cash('5')]), sell(kebede, one, [cash('5')])]);
    expect(results.map((r) => r.body.error?.code ?? r.status).sort()).toEqual([201, 'INSUFFICIENT_STOCK']);
    expect(await balance(lot)).toBe(0);
    expect(await saleCount()).toBe(1);
    expect(await reconcileLedger(db)).toEqual([]);
  });
});

describe('the counter', () => {
  it('shows a product as it sells now: priced units, what a sale could take and the nearest FEFO expiry', async () => {
    await receive(panadol.id, 'OLD', 5, -1);
    await receive(panadol.id, 'HELD', 5, 300, locations.quarantine);
    await receive(panadol.id, 'SOON', 4, 20);
    await receive(panadol.id, 'LATE', 30, 300);
    const read = async () => (await as(app, almaz, 'get', `/counter/products/${panadol.id}`)).body;

    expect(await read()).toEqual({
      id: panadol.id,
      internalCode: expect.any(String),
      genericId: null,
      brandName: 'Panadol',
      productClass: 'otc',
      sellable: 34,
      nearestExpiry: addDays(today(), 20),
      units: [
        { id: panadol.tablet, nameEn: 'Tablet', nameAm: null, factor: 1, price: '5.00' },
        { id: panadol.strip, nameEn: 'Strip', nameAm: null, factor: 10, price: '45.00' },
      ],
    });
    // The same rule as the sale: lots expiring within expiry.sale_block_days are not counted.
    await writeSetting(db, { actor: SYSTEM_ACTOR, key: 'expiry.sale_block_days', value: 30, branchId: null });
    expect(await read()).toMatchObject({ sellable: 30, nearestExpiry: addDays(today(), 300) });

    await as(app, manager, 'patch', `/products/${panadol.id}`).send({ isActive: false });
    expect((await as(app, almaz, 'get', `/counter/products/${panadol.id}`)).body.error.code).toBe('NOT_FOUND');
    expect((await as(app, manager, 'get', `/counter/products/${panadol.id}`)).body.error.code).toBe('FORBIDDEN');
  });

  it("tells the counter how cash totals round, and the seller's discount limit", async () => {
    expect((await as(app, almaz, 'get', '/counter/settings')).body).toEqual({
      cashRounding: null,
      counterMode: 'single_step',
      discountLimitPercent: '0',
    });
    await writeSetting(db, { actor: SYSTEM_ACTOR, key: 'pos.cash_rounding', value: '0.50', branchId: null });
    await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
    expect((await as(app, await signIn(app, 'cashier'), 'get', '/counter/settings')).body).toEqual({
      cashRounding: '0.50',
      counterMode: 'single_step',
      discountLimitPercent: '5.00',
    });
  });
});

describe('discounts', () => {
  type Discount = { percent: string } | { amount: string };
  type Approval = { username: string; pin: string; reason: string };
  const discounted = (
    who: Signed,
    lines: (Line & { discount?: Discount })[],
    payments: Payment[],
    extra: { discount?: Discount; approval?: Approval; idempotencyKey?: string } = {},
  ) => as(app, who, 'post', '/sales').send({ idempotencyKey: randomUUID(), lines, payments, ...extra });
  const approval = (username: string, pin = STAFF_PIN): Approval => ({ username, pin, reason: 'Loyal customer' });
  let seller: Signed;
  let sellerId: string;

  beforeEach(async () => {
    sellerId = await addStaff(db, 'seller', {
      branchIds: [branchId],
      permissions: ['pos.sell', 'pos.discount', 'shift.own'],
      discountLimitPercent: '10',
      pin: true,
    });
    seller = await signIn(app, 'seller');
    await addStaff(db, 'senior', {
      branchIds: [branchId],
      permissions: ['pos.discount'],
      discountLimitPercent: '20',
      pin: true,
    });
    await addStaff(db, 'junior', {
      branchIds: [branchId],
      permissions: ['pos.discount'],
      discountLimitPercent: '12',
      pin: true,
    });
    await addStaff(db, 'clerk', { branchIds: [branchId], permissions: ['pos.sell'], pin: true });
    await receive(panadol.id, 'A', 500, 300);
  });

  it("takes line and sale discounts off within the seller's limit, each line keeping its share", async () => {
    await openShift(seller, 'Till 1');
    // 2 strips: 90 less 5% = 85.50; 4 tablets: 20 less 1 = 19. Sale: 4% of 104.50 = 4.18, by 85.50 : 19.
    const res = await discounted(
      seller,
      [
        { unitId: panadol.strip, quantity: 2, discount: { percent: '5' } },
        { unitId: panadol.tablet, quantity: 4, discount: { amount: '1' } },
      ],
      [cash('100.32')],
      { discount: { percent: '4' } },
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const sale = res.body as Sale;
    expect(sale).toMatchObject({ discountTotal: '9.68', subtotal: '100.32', total: '100.32' });
    expect(sale.lines.map((l) => [l.discount, l.saleDiscount, l.lineTotal])).toEqual([
      ['4.50', '3.42', '82.08'],
      ['1.00', '0.76', '18.24'],
    ]);
    const stored = await db
      .selectFrom('sale')
      .select(['discount_total', 'discount_approval_id'])
      .where('id', '=', sale.id)
      .executeTakeFirstOrThrow();
    expect(stored).toEqual({ discount_total: '9.68', discount_approval_id: null });
    const [event] = await db
      .selectFrom('audit_event')
      .select('data')
      .where('seq', '>', mark)
      .where('action', '=', 'sale.completed')
      .orderBy('seq')
      .execute();
    expect(event?.data).toMatchObject({
      discountTotal: '9.68',
      discountPercent: '8.80',
      saleDiscount: { percent: '4' },
      approvalId: null,
    });
    expect(await reconcileLedger(db)).toEqual([]);
  });

  it("asks for a second user whose own limit covers a discount above the seller's, and records who approved it", async () => {
    await openShift(seller, 'Till 1');
    const key = randomUUID();
    const send = (extra: { approval?: Approval } = {}) =>
      discounted(seller, [{ unitId: panadol.strip, quantity: 1, discount: { percent: '15' } }], [cash('38.25')], {
        idempotencyKey: key,
        ...extra,
      });
    const refused = await send();
    expect(refused.status).toBe(403);
    expect(refused.body.error).toMatchObject({
      code: 'APPROVAL_REQUIRED',
      details: { permission: 'pos.discount', percent: '15.00', limit: '10.00' },
    });
    const reasonOf = async (approver: Approval) => (await send({ approval: approver })).body.error?.details?.reason;
    expect(await reasonOf(approval('seller'))).toBe('same_user');
    expect(await reasonOf(approval('clerk'))).toBe('not_permitted'); // may not give discounts
    expect(await reasonOf(approval('junior'))).toBe('not_permitted'); // 12% does not cover 15%
    expect(await reasonOf(approval('senior', '0000'))).toBe('invalid_credentials');
    expect(await saleCount()).toBe(0);

    const approved = await send({ approval: approval('senior') });
    expect(approved.status, JSON.stringify(approved.body)).toBe(201);
    expect(approved.body).toMatchObject({ discountTotal: '6.75', total: '38.25' });
    const stored = await db
      .selectFrom('approval')
      .innerJoin('sale', 'sale.discount_approval_id', 'approval.id')
      .select(['permission_code', 'requested_by', 'subject_type', 'subject_id', 'details', 'reason'])
      .executeTakeFirstOrThrow();
    expect(stored).toMatchObject({
      permission_code: 'pos.discount',
      requested_by: sellerId,
      subject_type: 'sale',
      subject_id: approved.body.id,
      reason: 'Loyal customer',
      details: { number: approved.body.number, discountTotal: '6.75', discountPercent: '15.00' },
    });
    const actions = await db
      .selectFrom('audit_event')
      .select(['action', 'data'])
      .where('seq', '>', mark)
      .where('action', 'in', ['approval.failed', 'approval.granted', 'sale.completed'])
      .orderBy('seq')
      .execute();
    expect(actions.map((a) => a.action)).toEqual([
      'approval.failed',
      'approval.failed',
      'approval.failed',
      'approval.failed',
      'approval.granted',
      'sale.completed',
    ]);
    expect(actions.at(-1)?.data).toMatchObject({ discountPercent: '15.00', approvalId: expect.any(String) });

    // The same sale sent again is the same sale, with or without the approval: no second approval is asked.
    const again = await send();
    expect([again.status, again.body.id]).toEqual([200, approved.body.id]);
    expect(await saleCount()).toBe(1);
  });

  it('needs approval for any discount from a seller without pos.discount, and none for a role without a limit', async () => {
    await openShift(almaz, 'Till 1');
    const small = await discounted(
      almaz,
      [{ unitId: panadol.tablet, quantity: 2, discount: { amount: '0.10' } }],
      [cash('9.90')],
    );
    expect(small.body.error).toMatchObject({ code: 'APPROVAL_REQUIRED', details: { limit: '0' } });
    await addStaff(db, 'boss', { branchIds: [branchId], roles: ['owner'] });
    const boss = await signIn(app, 'boss');
    await openShift(boss, 'Till 2');
    const large = await discounted(
      boss,
      [{ unitId: panadol.tablet, quantity: 2, discount: { percent: '50' } }],
      [cash('5')],
    );
    expect(large.status, JSON.stringify(large.body)).toBe(201);
  });

  it('never discounts a line below its cost unless the pharmacy allows it', async () => {
    await addStaff(db, 'boss', { branchIds: [branchId], roles: ['owner'] });
    const boss = await signIn(app, 'boss');
    await openShift(boss, 'Till 1');
    // A tablet costs 2 and sells at 5: 60% off leaves 2, the cost; 70% leaves 1.50.
    const atCost = await discounted(
      boss,
      [{ unitId: panadol.tablet, quantity: 2, discount: { percent: '60' } }],
      [cash('4')],
    );
    expect(atCost.status, JSON.stringify(atCost.body)).toBe(201);
    const below = () =>
      discounted(
        boss,
        [
          { unitId: panadol.strip, quantity: 1 },
          { unitId: panadol.tablet, quantity: 2, discount: { percent: '70' } },
        ],
        [cash('48')],
      );
    const refused = await below();
    expect(refused.status).toBe(422);
    expect(refused.body.error).toMatchObject({ code: 'BELOW_COST', details: { line: 1 } });
    expect(await saleCount()).toBe(1);
    await writeSetting(db, { actor: SYSTEM_ACTOR, key: 'pos.allow_below_cost', value: true, branchId: null });
    expect((await below()).status).toBe(201);
  });

  it('refuses a discount larger than what it comes off, or one that leaves nothing to pay', async () => {
    await addStaff(db, 'boss', { branchIds: [branchId], roles: ['owner'] });
    const boss = await signIn(app, 'boss');
    await openShift(boss, 'Till 1');
    const fieldOf = (res: { body: { error: { details: { issues: { path: unknown[] }[] } } } }) =>
      res.body.error.details.issues[0]?.path;
    const line = await discounted(
      boss,
      [{ unitId: panadol.tablet, quantity: 1, discount: { amount: '5.01' } }],
      [cash('5')],
    );
    expect([line.status, fieldOf(line)]).toEqual([400, ['body', 'lines', 0, 'discount']]);
    const sale = await discounted(boss, [{ unitId: panadol.tablet, quantity: 1 }], [cash('5')], {
      discount: { amount: '6' },
    });
    expect(fieldOf(sale)).toEqual(['body', 'discount']);
    await writeSetting(db, { actor: SYSTEM_ACTOR, key: 'pos.allow_below_cost', value: true, branchId: null });
    const free = await discounted(boss, [{ unitId: panadol.tablet, quantity: 1 }], [cash('5')], {
      discount: { percent: '100' },
    });
    expect([free.status, fieldOf(free)]).toEqual([400, ['body', 'discount']]);
    const freeLine = await discounted(
      boss,
      [{ unitId: panadol.tablet, quantity: 1, discount: { percent: '100' } }],
      [cash('5')],
    );
    expect(fieldOf(freeLine)).toEqual(['body', 'lines', 0, 'discount']);
    expect(await saleCount()).toBe(0);
  });

  it("takes the seller's limit from their roles, as the role editor sets it", async () => {
    await addStaff(db, 'admin', { branchIds: [branchId], roles: ['owner'] });
    const admin = await signIn(app, 'admin');
    await addStaff(db, 'cashier', { branchIds: [branchId], roles: ['cashier'] });
    const cashier = await signIn(app, 'cashier');
    await openShift(cashier, 'Till 1');
    const tenPercent = () =>
      discounted(cashier, [{ unitId: panadol.tablet, quantity: 2, discount: { percent: '10' } }], [cash('9')]);
    expect((await tenPercent()).body.error.code).toBe('APPROVAL_REQUIRED');
    const role = await db.selectFrom('role').select('id').where('code', '=', 'cashier').executeTakeFirstOrThrow();
    const changed = await as(app, admin, 'patch', `/roles/${role.id}`).send({ discountLimitPercent: '10' });
    expect(changed.status, JSON.stringify(changed.body)).toBe(200);
    expect(changed.body.discountLimitPercent).toBe('10.00');
    expect((await tenPercent()).status).toBe(201);
    const tooHigh = await as(app, admin, 'patch', `/roles/${role.id}`).send({ discountLimitPercent: '100.5' });
    expect(tooHigh.status).toBe(400);
  });
});

const print = (who: Signed, saleId: string, width = '80', language = 'en') =>
  as(app, who, 'post', `/sales/${saleId}/receipt/prints`).send({ width, language });

describe('receipts', () => {
  it('gives what the receipt prints: letterhead, the sale without costs, and an internal issuer', async () => {
    await receive(panadol.id, 'A', 100, 300);
    await openShift(pharmacist, 'Till 1');
    const sale = (await sell(pharmacist, [{ unitId: panadol.strip, quantity: 1 }], [cash('45', '50')])).body as Sale;
    const res = await as(app, pharmacist, 'get', `/sales/${sale.id}/receipt`);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      pharmacy: { nameEn: expect.any(String), nameAm: expect.any(String), vatRegistered: false },
      branch: { nameEn: expect.any(String) },
      issuer: 'internal',
      fiscalNumber: null,
      fiscalQr: null,
      prints: 0,
      width: '80',
      language: 'am',
      sale: { id: sale.id, number: sale.number, total: '45.00', change: '5.00', soldBy: { name: 'pharmacist Bekele' } },
    });
    // The pharmacist may see costs, but a receipt never shows them.
    expect(res.body.sale.lines[0].lots[0].unitCost).toBeNull();

    await writeSetting(db, { actor: SYSTEM_ACTOR, key: 'pos.receipt_width', value: '58', branchId });
    expect((await as(app, manager, 'get', `/sales/${sale.id}/receipt`)).body.width).toBe('58');
    expect((await as(app, almaz, 'get', `/sales/${randomUUID()}/receipt`)).body.error.code).toBe('NOT_FOUND');
  });

  it('prints the original once, marks every later print COPY, and audits the copies', async () => {
    await receive(panadol.id, 'A', 100, 300);
    await openShift(almaz, 'Till 1');
    const sale = (await sell(almaz, [{ unitId: panadol.tablet, quantity: 1 }], [cash('5')])).body as Sale;
    const first = await print(almaz, sale.id);
    expect([first.status, first.body]).toEqual([201, { printNo: 1, copy: false }]);
    // Two copies at the same moment are numbered one after the other.
    const copies = await Promise.all([print(kebede, sale.id, '58', 'am'), print(almaz, sale.id)]);
    expect(copies.map((c) => c.body.printNo).sort()).toEqual([2, 3]);
    expect(copies.every((c) => c.body.copy)).toBe(true);
    expect((await as(app, almaz, 'get', `/sales/${sale.id}/receipt`)).body.prints).toBe(3);

    const events = await db
      .selectFrom('audit_event')
      .select(['entity_id', 'data'])
      .where('seq', '>', mark)
      .where('action', '=', 'sale.receipt_reprinted')
      .orderBy('seq')
      .execute();
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({ entity_id: sale.id, data: { number: sale.number } });

    // Those who only read sales do not print them; a print names a known width and language.
    expect((await print(manager, sale.id)).status).toBe(403);
    expect((await print(almaz, sale.id, '76')).status).toBe(400);
    expect((await print(almaz, randomUUID())).body.error.code).toBe('NOT_FOUND');
  });
});

const hold = (who: Signed, body: Record<string, unknown>) => as(app, who, 'post', '/held-sales').send(body);
const heldList = (who: Signed, query = '') => as(app, who, 'get', `/held-sales${query}`);
const heldAudit = () =>
  db
    .selectFrom('audit_event')
    .select(['entity_id', 'data'])
    .where('seq', '>', mark)
    .where('action', '=', 'sale.held_discarded')
    .orderBy('seq')
    .execute();

describe('held sales', () => {
  it('holds a sale without a number or stock, and another seller recalls it once, priced again', async () => {
    await receive(panadol.id, 'A', 30, 300);
    const amoxil = await product('Amoxil');
    const held = await hold(almaz, {
      note: '  the man in the blue cap ',
      discount: { percent: '5' },
      lines: [
        { unitId: panadol.strip, quantity: 2, discount: { amount: '3' } },
        { unitId: amoxil.tablet, quantity: 4 },
      ],
    });
    expect(held.status, JSON.stringify(held.body)).toBe(201);
    expect(held.body).toMatchObject({
      note: 'the man in the blue cap',
      heldBy: { name: 'almaz Bekele' },
      stale: false,
      discount: { percent: '5.00' },
      lines: [
        {
          lineNo: 1,
          product: { id: panadol.id, brandName: 'Panadol' },
          unit: { id: panadol.strip, nameEn: 'Strip' },
          quantity: 2,
          discount: { amount: '3.00' },
        },
        { lineNo: 2, product: { id: amoxil.id }, quantity: 4, discount: null },
      ],
    });
    expect(held.body).not.toHaveProperty('number');
    // Nothing is reserved: the counter can still sell all 30 tablets.
    expect((await as(app, kebede, 'get', `/counter/products/${panadol.id}`)).body.sellable).toBe(30);

    // Found by the note, the holder or a product, at the branch; Amoxil alone is not held.
    for (const search of ['blue cap', 'ALMAZ', 'panadol amox']) {
      const list = await heldList(kebede, `?search=${encodeURIComponent(search)}`);
      expect([list.body.total, list.body.heldSales[0]?.id], search).toEqual([1, held.body.id]);
    }
    expect((await heldList(kebede, '?search=aspirin')).body).toMatchObject({ heldSales: [], total: 0 });
    expect((await heldList(kebede)).body).toMatchObject({ total: 1, stale: 0, staleAfterDays: 1 });

    // The price changes while it waits: the sale completed after the recall takes the new one.
    await as(app, manager, 'post', `/products/${panadol.id}/units/${panadol.strip}/prices`).send({ price: '50' });
    const recalled = await as(app, kebede, 'post', `/held-sales/${held.body.id}/recall`);
    expect([recalled.status, recalled.body]).toEqual([200, held.body]);
    expect((await as(app, almaz, 'post', `/held-sales/${held.body.id}/recall`)).body.error.code).toBe('NOT_FOUND');
    expect((await heldList(kebede)).body.total).toBe(0);
    await openShift(kebede, 'Till 1');
    const sale = await sell(kebede, [{ unitId: panadol.strip, quantity: 2 }], [cash('100')]);
    expect([sale.status, sale.body.lines[0].unitPrice]).toEqual([201, '50.00']);
    // Holding and recalling record nothing in the audit trail.
    expect(await heldAudit()).toEqual([]);
  });

  it('lets only one of two counters recall the same held sale', async () => {
    const held = (await hold(almaz, { lines: [{ unitId: panadol.tablet, quantity: 1 }] })).body;
    const results = await Promise.all([
      as(app, almaz, 'post', `/held-sales/${held.id}/recall`),
      as(app, kebede, 'post', `/held-sales/${held.id}/recall`),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 404]);
  });

  it('lists held sales older than the setting as stale, and removes them, audited', async () => {
    const old = (await hold(almaz, { note: 'old', lines: [{ unitId: panadol.tablet, quantity: 1 }] })).body;
    const recent = (await hold(kebede, { note: 'recent', lines: [{ unitId: panadol.strip, quantity: 1 }] })).body;
    const other = (await hold(kebede, { note: 'other', lines: [{ unitId: panadol.strip, quantity: 1 }] })).body;
    await owner.db
      .updateTable('held_sale')
      .set({ held_at: sql`now() - interval '3 days'` })
      .where('id', '=', old.id)
      .execute();

    const all = (await heldList(almaz)).body;
    expect(all.heldSales.map((h: { note: string; stale: boolean }) => [h.note, h.stale])).toEqual([
      ['other', false],
      ['recent', false],
      ['old', true],
    ]);
    expect(all.stale).toBe(1);
    expect((await heldList(almaz, '?stale=true')).body.heldSales.map((h: { id: string }) => h.id)).toEqual([old.id]);
    expect((await heldList(almaz, '?stale=false&pageSize=1&page=2')).body).toMatchObject({
      total: 2,
      stale: 1,
      heldSales: [{ id: recent.id }],
    });
    await writeSetting(db, { actor: SYSTEM_ACTOR, key: 'pos.held_sale_days', value: 5, branchId });
    expect((await heldList(almaz)).body).toMatchObject({ stale: 0, staleAfterDays: 5 });
    await writeSetting(db, { actor: SYSTEM_ACTOR, key: 'pos.held_sale_days', value: 2, branchId });

    const removed = await as(app, kebede, 'post', '/held-sales/remove-stale');
    expect([removed.status, removed.body]).toEqual([200, { removed: 1 }]);
    const discarded = await as(app, almaz, 'delete', `/held-sales/${other.id}`);
    expect(discarded.status).toBe(204);
    expect((await as(app, almaz, 'delete', `/held-sales/${other.id}`)).body.error.code).toBe('NOT_FOUND');
    expect((await heldList(almaz)).body.heldSales.map((h: { id: string }) => h.id)).toEqual([recent.id]);

    const events = await heldAudit();
    expect(events.map((e) => [e.entity_id, e.data])).toEqual([
      [old.id, { note: 'old', heldAt: all.heldSales[2].heldAt, stale: true }],
      [other.id, { note: 'other', heldAt: other.heldAt, stale: false, heldBy: 'kebede Bekele', lines: 1 }],
    ]);
  });

  it('holds known units only, and only for those who sell', async () => {
    expect((await hold(almaz, { lines: [{ unitId: randomUUID(), quantity: 1 }] })).body.error.code).toBe('NOT_FOUND');
    expect((await hold(almaz, { lines: [] })).status).toBe(400);
    expect((await hold(manager, { lines: [{ unitId: panadol.tablet, quantity: 1 }] })).status).toBe(403);
    expect((await heldList(manager)).status).toBe(403);
    expect((await heldList(almaz)).body.total).toBe(0);
  });
});

describe('migration 0028', () => {
  it('never changes an issued receipt or a print', async () => {
    await receive(panadol.id, 'A', 10, 300);
    await openShift(almaz, 'Till 1');
    const sale = (await sell(almaz, [{ unitId: panadol.tablet, quantity: 1 }], [cash('5')])).body as Sale;
    await print(almaz, sale.id);
    expect(
      await pgErrorCode(
        db.updateTable('sale_receipt').set({ fiscal_number: 'X' }).where('sale_id', '=', sale.id).execute(),
      ),
    ).toBe('42501');
    expect(await pgErrorCode(owner.db.deleteFrom('receipt_print').where('sale_id', '=', sale.id).execute())).toBe(
      '23001',
    );
  });
});

describe('migration 0027', () => {
  it('keeps a line total equal to its price less its discounts', async () => {
    await receive(panadol.id, 'A', 10, 300);
    await openShift(almaz, 'Till 1');
    const sale = (await sell(almaz, [{ unitId: panadol.tablet, quantity: 1 }], [cash('5')])).body as Sale;
    const line = await owner.db
      .selectFrom('sale_line')
      .selectAll()
      .where('sale_id', '=', sale.id)
      .executeTakeFirstOrThrow();
    const insertLine = (changes: Record<string, unknown>) =>
      pgErrorCode(
        owner.db
          .insertInto('sale_line')
          .values({ ...line, id: randomUUID(), line_no: 2, ...changes })
          .execute(),
      );
    expect(await insertLine({ discount: '1', line_total: '5' })).toBe('23514');
    expect(await insertLine({ discount: '3', sale_discount: '3', line_total: '-1' })).toBe('23514');
  });
});

describe('migration 0026', () => {
  it('never changes a sale, and refuses one that does not add up', async () => {
    await receive(panadol.id, 'A', 10, 300);
    await openShift(almaz, 'Till 1');
    const sale = (await sell(almaz, [{ unitId: panadol.tablet, quantity: 1 }], [cash('5')])).body as Sale;
    expect(await pgErrorCode(db.updateTable('sale').set({ total: '1' }).where('id', '=', sale.id).execute())).toBe(
      '42501',
    );
    expect(
      await pgErrorCode(owner.db.updateTable('sale').set({ total: '1' }).where('id', '=', sale.id).execute()),
    ).toBe('23001');
    expect(await pgErrorCode(db.deleteFrom('sale_payment').execute())).toBe('42501');

    const shiftId = sale.shiftId;
    const header = await db
      .selectFrom('sale')
      .select(['shift_id', 'created_by'])
      .where('id', '=', sale.id)
      .executeTakeFirstOrThrow();
    expect(
      await pgErrorCode(
        withTransaction(db, async (tx) => {
          await tx
            .insertInto('sale')
            .values({
              number: 'X-1',
              branch_id: branchId,
              shift_id: shiftId,
              business_date: today(),
              subtotal: '5',
              tax_total: '0',
              rounding: '0',
              total: '5',
              idempotency_key: randomUUID(),
              request_hash: '0'.repeat(64),
              created_by: header.created_by,
            })
            .execute();
        }),
      ),
    ).toBe('23514');
  });
});

describe('voids and customer returns', () => {
  type Approval = { username: string; pin: string; reason: string };
  let cashier: Signed;
  let druggist: Signed;
  const voidSale = (who: Signed, saleId: string, body: { reason: string; approval?: Approval }) =>
    as(app, who, 'post', `/sales/${saleId}/void`).send(body);
  type ReturnLine = { lineNo: number; quantity: number; restock?: boolean };
  const returnSale = (
    who: Signed,
    saleId: string,
    lines: ReturnLine[],
    extra: { idempotencyKey?: string; methodId?: string; reference?: string } = {},
  ) =>
    as(app, who, 'post', '/sale-returns').send({
      idempotencyKey: extra.idempotencyKey ?? randomUUID(),
      saleId,
      reason: 'Customer changed their mind',
      refund: { methodId: extra.methodId ?? methods.CASH!, reference: extra.reference },
      lines,
    });
  const movementsOf = (docType: string, docId: string) =>
    db
      .selectFrom('stock_movement')
      .select(['lot_id', 'location_id', 'qty_delta', 'unit_cost', 'movement_type'])
      .where('doc_type', '=', docType)
      .where('doc_id', '=', docId)
      .orderBy('lot_id')
      .orderBy('location_id')
      .execute();
  const cogsOf = (rows: { qty_delta: number; unit_cost: string }[]) =>
    Money.sum(rows.map((m) => Money.of(m.unit_cost).times(m.qty_delta))).toFixed();

  beforeEach(async () => {
    await addStaff(db, 'cashier', {
      branchIds: [branchId],
      permissions: ['pos.sell', 'pos.void', 'pos.return', 'shift.own'],
    });
    cashier = await signIn(app, 'cashier');
    await addStaff(db, 'druggist', {
      branchIds: [branchId],
      permissions: ['pos.sell', 'pos.return', 'shift.own', 'rx.dispense', 'costs.view'],
      qualification: 'pharmacist',
    });
    druggist = await signIn(app, 'druggist');
    await addStaff(db, 'supervisor', { branchIds: [branchId], permissions: ['pos.void'], pin: true });
  });

  it('voids a sale in its open shift: every lot back at its cost, the cash out of the drawer, audited', async () => {
    const early = await receive(panadol.id, 'EARLY', 15, 100, locations.sellable, '2');
    const late = await receive(panadol.id, 'LATE', 100, 300, locations.sellable, '2.5');
    const shiftId = await openShift(cashier, 'Till 1');
    const sold = await sell(cashier, [{ unitId: panadol.strip, quantity: 2 }], [cash('90')]);
    expect(sold.status, JSON.stringify(sold.body)).toBe(201);
    const sale = sold.body as Sale;

    expect((await voidSale(cashier, sale.id, { reason: 'x' })).status).toBe(400); // a reason of 3 or more
    const res = await voidSale(cashier, sale.id, { reason: 'Rang up the wrong product' });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toMatchObject({
      id: sale.id,
      voided: { number: expect.stringMatching(/-VOD-\d{4}-000001$/), reason: 'Rang up the wrong product' },
      returns: [],
    });
    expect([await balance(early), await balance(late)]).toEqual([15, 100]);
    const back = await movementsOf('VOD', sale.id);
    expect(back.every((m) => m.movement_type === 'void')).toBe(true);
    const out = await movementsOf('SAL', sale.id);
    expect(cogsOf(back)).toBe('42.50'); // 15 × 2 + 5 × 2.5: the cost that left, coming back
    expect(
      Money.of(cogsOf(back))
        .plus(Money.of(cogsOf(out)))
        .toFixed(),
    ).toBe('0.00');
    expect(await reconcileLedger(db)).toEqual([]);
    const shift = (await as(app, manager, 'get', `/shifts/${shiftId}`)).body;
    expect(shift).toMatchObject({ cashSales: '90.00', cashRefunds: '90.00', expectedCash: '100.00' });
    const events = await db
      .selectFrom('audit_event')
      .select(['action', 'entity_id', 'data'])
      .where('seq', '>', mark)
      .where('action', '=', 'sale.voided')
      .execute();
    expect(events).toEqual([
      {
        action: 'sale.voided',
        entity_id: sale.id,
        data: expect.objectContaining({ number: sale.number, reason: 'Rang up the wrong product', total: '90.00' }),
      },
    ]);

    // Once only; and a voided sale is not returned.
    const again = await voidSale(cashier, sale.id, { reason: 'Again' });
    expect([again.status, again.body.error?.code, again.body.error?.details?.reason]).toEqual([
      409,
      'SALE_NOT_VOIDABLE',
      'voided',
    ]);
    const returned = await returnSale(cashier, sale.id, [{ lineNo: 1, quantity: 1 }]);
    expect([returned.status, returned.body.error?.code]).toEqual([409, 'SALE_VOIDED']);
  });

  it('voids only while the shift is open, and needs a second user above the setting', async () => {
    await receive(panadol.id, 'A', 500, 300);
    const shiftId = await openShift(cashier, 'Till 1');
    const big = (await sell(cashier, [{ unitId: panadol.strip, quantity: 3 }], [cash('135')])).body as Sale;
    const small = (await sell(cashier, [{ unitId: panadol.tablet, quantity: 2 }], [cash('10')])).body as Sale;
    await writeSetting(db, { actor: SYSTEM_ACTOR, key: 'pos.void_approval_above', value: '100.00', branchId: null });

    const refused = await voidSale(cashier, big.id, { reason: 'Wrong patient' });
    expect([refused.status, refused.body.error?.code, refused.body.error?.details]).toEqual([
      403,
      'APPROVAL_REQUIRED',
      { permission: 'pos.void', total: '135.00', limit: '100.00' },
    ]);
    const approval = { username: 'supervisor', pin: STAFF_PIN, reason: 'Checked the receipt' };
    const approved = await voidSale(cashier, big.id, { reason: 'Wrong patient', approval });
    expect(approved.status, JSON.stringify(approved.body)).toBe(200);
    const stored = await db
      .selectFrom('approval')
      .innerJoin('sale_void', 'sale_void.approval_id', 'approval.id')
      .select(['permission_code', 'subject_id'])
      .executeTakeFirstOrThrow();
    expect(stored).toEqual({ permission_code: 'pos.void', subject_id: big.id });

    // Once the shift is closed, its sales are corrected by returns.
    const close = await as(app, cashier, 'post', `/shifts/${shiftId}/close`).send({
      denominations: { '10': 1 },
      varianceNote: 'Counted after the void',
    });
    expect(close.status, JSON.stringify(close.body)).toBe(200);
    const late = await voidSale(cashier, small.id, { reason: 'Too late' });
    expect([late.status, late.body.error?.details?.reason]).toEqual([409, 'shift_closed']);
  });

  it('takes back part of a sale at its share, to Quarantine, refunded from the returner’s shift', async () => {
    const lot = await receive(panadol.id, 'A', 100, 300, locations.sellable, '2');
    await openShift(cashier, 'Till 1');
    const sale = (
      await sell(
        cashier,
        [
          { unitId: panadol.strip, quantity: 3 },
          { unitId: panadol.tablet, quantity: 4 },
        ],
        [cash('155')],
      )
    ).body as Sale;
    const returnerShift = await openShift(druggist, 'Till 2');

    // The sale is found by its number, as scanned from the receipt.
    const found = await as(app, druggist, 'get', `/sales/by-number/${sale.number.toLowerCase()}`);
    expect([found.status, found.body.id]).toEqual([200, sale.id]);
    expect((await as(app, druggist, 'get', '/sales/by-number/B01-SAL-2026-999999')).status).toBe(404);

    const res = await returnSale(druggist, sale.id, [{ lineNo: 1, quantity: 1 }]);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({
      number: expect.stringMatching(/-SRT-\d{4}-000001$/),
      sale: { id: sale.id, number: sale.number },
      shiftId: returnerShift,
      subtotal: '45.00',
      rounding: '0.00',
      total: '45.00',
      refund: { method: { code: 'CASH' }, reference: null },
      lines: [{ lineNo: 1, quantity: 1, baseQuantity: 10, amount: '45.00', disposition: 'quarantine' }],
    });
    expect([await balance(lot), await balance(lot, locations.quarantine)]).toEqual([66, 10]);
    const back = await movementsOf('SRT', res.body.id);
    expect(back).toEqual([
      {
        lot_id: lot,
        location_id: locations.quarantine,
        qty_delta: 10,
        unit_cost: '2.0000',
        movement_type: 'sale_return',
      },
    ]);
    expect(await reconcileLedger(db)).toEqual([]);
    expect((await as(app, manager, 'get', `/shifts/${returnerShift}`)).body).toMatchObject({ cashRefunds: '45.00' });

    // What is left: 2 strips and 4 tablets; more than that is refused.
    const read = (await as(app, druggist, 'get', `/sales/${sale.id}`)).body as Sale;
    expect(read.lines.map((l) => l.returned)).toEqual([1, 0]);
    expect(read.returns).toEqual([expect.objectContaining({ id: res.body.id, total: '45.00' })]);
    const over = await returnSale(druggist, sale.id, [{ lineNo: 1, quantity: 3 }]);
    expect([over.status, over.body.error?.details?.issues?.[0]?.path]).toEqual([400, ['body', 'lines', 0, 'quantity']]);
    expect((await returnSale(druggist, sale.id, [{ lineNo: 9, quantity: 1 }])).status).toBe(400);

    // The rest, restocked by the pharmacist: back on the shelf it was sold from.
    const rest = await returnSale(druggist, sale.id, [
      { lineNo: 1, quantity: 2, restock: true },
      { lineNo: 2, quantity: 4, restock: true },
    ]);
    expect(rest.status, JSON.stringify(rest.body)).toBe(201);
    expect(rest.body).toMatchObject({ subtotal: '110.00', total: '110.00' });
    expect(await balance(lot)).toEqual(90);
    // Sold, returned and the void are one ledger: the returns' cost equals what the sale took.
    const out = await movementsOf('SAL', sale.id);
    const returns = [...back, ...(await movementsOf('SRT', rest.body.id))];
    expect(
      Money.of(cogsOf(out))
        .plus(Money.of(cogsOf(returns)))
        .toFixed(),
    ).toBe('0.00');
    const all = await returnSale(druggist, sale.id, [{ lineNo: 2, quantity: 1 }]);
    expect(all.status).toBe(400);

    // A sale with returns is not voided.
    const voided = await voidSale(cashier, sale.id, { reason: 'Too late now' });
    expect([voided.status, voided.body.error?.details?.reason]).toEqual([409, 'returned']);
    const audit = await db
      .selectFrom('audit_event')
      .select('entity_id')
      .where('seq', '>', mark)
      .where('action', '=', 'sale.returned')
      .execute();
    expect(audit.map((a) => a.entity_id).sort()).toEqual([res.body.id, rest.body.id].sort());
    const got = await as(app, cashier, 'get', `/sale-returns/${res.body.id}`);
    expect([got.status, got.body.lines[0].lots[0].unitCost]).toEqual([200, null]);
  });

  it('restocks only by a pharmacist and only sellable stock, and needs a refund method that can refund', async () => {
    await receive(panadol.id, 'A', 100, 300);
    await openShift(cashier, 'Till 1');
    const sale = (await sell(cashier, [{ unitId: panadol.strip, quantity: 2 }], [cash('90')])).body as Sale;

    const notPharmacist = await returnSale(cashier, sale.id, [{ lineNo: 1, quantity: 1, restock: true }]);
    expect([notPharmacist.status, notPharmacist.body.error?.code, notPharmacist.body.error?.details]).toEqual([
      403,
      'QUALIFICATION_REQUIRED',
      { permission: 'rx.dispense', qualifications: ['pharmacist'] },
    ]);
    // Without a shift of one's own, nothing is refunded.
    const noShift = await returnSale(druggist, sale.id, [{ lineNo: 1, quantity: 1 }]);
    expect([noShift.status, noShift.body.error?.code]).toEqual([409, 'SHIFT_NOT_OPEN']);
    await openShift(druggist, 'Till 2');
    await db.updateTable('batch').set({ status: 'blocked' }).execute();
    const blocked = await returnSale(druggist, sale.id, [{ lineNo: 1, quantity: 1, restock: true }]);
    expect([blocked.status, blocked.body.error?.details?.issues?.[0]?.path]).toEqual([
      400,
      ['body', 'lines', 0, 'restock'],
    ]);
    const credit = await returnSale(druggist, sale.id, [{ lineNo: 1, quantity: 1 }], { methodId: methods.CREDIT });
    expect([credit.status, credit.body.error?.details?.issues?.[0]?.path]).toEqual([
      400,
      ['body', 'refund', 'methodId'],
    ]);
    const telebirr = await returnSale(druggist, sale.id, [{ lineNo: 1, quantity: 1 }], { methodId: methods.TELEBIRR });
    expect([telebirr.status, telebirr.body.error?.details?.issues?.[0]?.path]).toEqual([
      400,
      ['body', 'refund', 'reference'],
    ]);
  });

  it('returns the same return for the same request, and takes back the last unit once at the same moment', async () => {
    await receive(panadol.id, 'A', 100, 300);
    await openShift(cashier, 'Till 1');
    const sale = (await sell(cashier, [{ unitId: panadol.tablet, quantity: 1 }], [cash('5')])).body as Sale;
    await openShift(druggist, 'Till 2');
    const key = randomUUID();
    const first = await returnSale(druggist, sale.id, [{ lineNo: 1, quantity: 1 }], { idempotencyKey: key });
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    const again = await returnSale(druggist, sale.id, [{ lineNo: 1, quantity: 1 }], { idempotencyKey: key });
    expect([again.status, again.body.id]).toEqual([200, first.body.id]);

    const other = (await sell(cashier, [{ unitId: panadol.tablet, quantity: 1 }], [cash('5')])).body as Sale;
    const both = await Promise.all([
      returnSale(druggist, other.id, [{ lineNo: 1, quantity: 1 }]),
      returnSale(cashier, other.id, [{ lineNo: 1, quantity: 1 }]),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 400]);
  });
});

describe('credit sales', () => {
  let finance: Signed;
  let clinic: { id: string; code: string };
  const onCredit = (who: Signed, lines: Line[], payments: Payment[], customerId: string | null = clinic.id) =>
    as(app, who, 'post', '/sales').send({ idempotencyKey: randomUUID(), lines, payments, customerId });
  const credit = (amount: string): Payment => ({ methodId: methods.CREDIT!, amount });
  const creditOf = async (id = clinic.id) => (await as(app, finance, 'get', `/customers/${id}/credit`)).body;

  beforeEach(async () => {
    await addStaff(db, 'finance', {
      branchIds: [branchId],
      permissions: ['finance.manage', 'pos.return', 'shift.own'],
    });
    finance = await signIn(app, 'finance');
    const created = await as(app, finance, 'post', '/customers').send({ name: 'Bole Clinic', creditLimit: '200' });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    clinic = created.body;
    await receive(panadol.id, 'A', 500, 300);
  });

  it('sells on credit within the limit, part credit and part cash, and the balance follows from the documents', async () => {
    const shiftId = await openShift(almaz, 'Till 1');
    expect(await creditOf()).toEqual({
      customerId: clinic.id,
      creditLimit: '200.00',
      balance: '0.00',
      available: '200.00',
    });

    const res = await onCredit(almaz, [{ unitId: panadol.strip, quantity: 3 }], [credit('100'), cash('35')]);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body).toMatchObject({
      total: '135.00',
      customer: { id: clinic.id, code: clinic.code, name: 'Bole Clinic' },
      payments: [
        { method: { code: 'CASH' }, amount: '35.00' },
        { method: { code: 'CREDIT', kind: 'credit' }, amount: '100.00' },
      ],
    });
    expect(await creditOf()).toMatchObject({ balance: '100.00', available: '100.00' });
    // Only the cash went into the drawer.
    expect((await as(app, manager, 'get', `/shifts/${shiftId}`)).body).toMatchObject({ cashSales: '35.00' });

    // 101 more would pass the limit of 200: refused, nothing sold.
    const over = await onCredit(almaz, [{ unitId: panadol.strip, quantity: 3 }], [credit('101'), cash('34')]);
    expect([over.status, over.body.error?.code, over.body.error?.details]).toEqual([
      409,
      'CREDIT_LIMIT_EXCEEDED',
      { customer: clinic.code, limit: '200.00', balance: '100.00', credit: '101.00' },
    ]);
    expect(await saleCount()).toBe(1);
    const exact = await onCredit(almaz, [{ unitId: panadol.tablet, quantity: 20 }], [credit('100')]);
    expect(exact.status, JSON.stringify(exact.body)).toBe(201);
    expect(await creditOf()).toMatchObject({ balance: '200.00', available: '0.00' });
  });

  it('needs an active customer for credit, and names one on a cash sale too', async () => {
    await openShift(almaz, 'Till 1');
    const none = await onCredit(almaz, [{ unitId: panadol.tablet, quantity: 2 }], [credit('10')], null);
    expect([none.status, none.body.error?.details?.issues?.[0]?.path]).toEqual([400, ['body', 'customerId']]);
    const unknown = await onCredit(almaz, [{ unitId: panadol.tablet, quantity: 2 }], [credit('10')], randomUUID());
    expect([unknown.status, unknown.body.error?.details?.issues?.[0]?.message]).toEqual([400, 'No such customer']);
    await as(app, finance, 'patch', `/customers/${clinic.id}`).send({ isActive: false });
    const inactive = await onCredit(almaz, [{ unitId: panadol.tablet, quantity: 2 }], [credit('10')]);
    expect(inactive.body.error?.details?.issues?.[0]?.message).toBe('This customer is switched off');
    await as(app, finance, 'patch', `/customers/${clinic.id}`).send({ isActive: true });

    const named = await onCredit(almaz, [{ unitId: panadol.tablet, quantity: 2 }], [cash('10')]);
    expect([named.status, named.body.customer?.id]).toEqual([201, clinic.id]);
    expect(await creditOf()).toMatchObject({ balance: '0.00' });
  });

  it('lets only one of two counters take the last of the credit at the same moment', async () => {
    await openShift(almaz, 'Till 1');
    await openShift(kebede, 'Till 2');
    const both = await Promise.all([
      onCredit(almaz, [{ unitId: panadol.tablet, quantity: 30 }], [credit('150')]),
      onCredit(kebede, [{ unitId: panadol.tablet, quantity: 30 }], [credit('150')]),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await creditOf()).toMatchObject({ balance: '150.00' });
  });

  it('takes credit back by a void or a return to the account, and lists it all on the statement', async () => {
    await addStaff(db, 'voider', { branchIds: [branchId], permissions: ['pos.sell', 'pos.void', 'shift.own'] });
    const voider = await signIn(app, 'voider');
    await openShift(voider, 'Till 1');
    const first = (await onCredit(voider, [{ unitId: panadol.strip, quantity: 2 }], [credit('90')])).body as Sale;
    const second = (await onCredit(voider, [{ unitId: panadol.tablet, quantity: 10 }], [credit('50')])).body as Sale;
    const cashSale = (await sell(voider, [{ unitId: panadol.tablet, quantity: 2 }], [cash('10')])).body as Sale;
    expect(await creditOf()).toMatchObject({ balance: '140.00' });

    const voided = await as(app, voider, 'post', `/sales/${second.id}/void`).send({ reason: 'Wrong customer' });
    expect(voided.status, JSON.stringify(voided.body)).toBe(200);
    expect(await creditOf()).toMatchObject({ balance: '90.00' });

    await openShift(finance, 'Till 2');
    const refund = (saleId: string, quantity: number) =>
      as(app, finance, 'post', '/sale-returns').send({
        idempotencyKey: randomUUID(),
        saleId,
        reason: 'Unopened',
        refund: { methodId: methods.CREDIT },
        lines: [{ lineNo: 1, quantity }],
      });
    const returned = await refund(first.id, 1);
    expect(returned.status, JSON.stringify(returned.body)).toBe(201);
    expect(returned.body).toMatchObject({ total: '45.00', refund: { method: { code: 'CREDIT' } } });
    expect(await creditOf()).toMatchObject({ balance: '45.00', available: '155.00' });
    // A sale without a customer is not refunded to an account.
    const noAccount = await refund(cashSale.id, 1);
    expect([noAccount.status, noAccount.body.error?.details?.issues?.[0]?.path]).toEqual([
      400,
      ['body', 'refund', 'methodId'],
    ]);

    const statement = await as(app, finance, 'get', `/customers/${clinic.id}/statement`);
    expect(statement.status, JSON.stringify(statement.body)).toBe(200);
    expect(statement.body).toMatchObject({
      customer: { id: clinic.id, creditLimit: '200.00' },
      to: today(),
      from: addDays(today(), -30),
      opening: '0.00',
      closing: '45.00',
    });
    expect(
      statement.body.entries.map((e: { type: string; saleNumber: string; amount: string; balance: string }) => [
        e.type,
        e.saleNumber,
        e.amount,
        e.balance,
      ]),
    ).toEqual([
      ['sale', first.number, '90.00', '90.00'],
      ['sale', second.number, '50.00', '140.00'],
      ['void', second.number, '-50.00', '90.00'],
      ['return', first.number, '-45.00', '45.00'],
    ]);
    // A later period opens with what was owed before it.
    const later = await as(app, finance, 'get', `/customers/${clinic.id}/statement?from=${addDays(today(), 1)}`);
    expect(later.status).toBe(400); // it would end before it starts
    const next = await as(
      app,
      finance,
      'get',
      `/customers/${clinic.id}/statement?from=${addDays(today(), 1)}&to=${addDays(today(), 5)}`,
    );
    expect(next.body).toMatchObject({ opening: '45.00', closing: '45.00', entries: [] });
    // The counter reads the credit, not the statement.
    expect((await as(app, almaz, 'get', `/customers/${clinic.id}/credit`)).status).toBe(200);
    expect((await as(app, almaz, 'get', `/customers/${clinic.id}/statement`)).status).toBe(403);
  });

  it('refunds to credit at most what is still owed on the sale', async () => {
    await openShift(almaz, 'Till 1');
    const sale = (await onCredit(almaz, [{ unitId: panadol.strip, quantity: 2 }], [credit('45'), cash('45')]))
      .body as Sale;
    await openShift(finance, 'Till 2');
    const both = await as(app, finance, 'post', '/sale-returns').send({
      idempotencyKey: randomUUID(),
      saleId: sale.id,
      reason: 'Unopened',
      refund: { methodId: methods.CREDIT },
      lines: [{ lineNo: 1, quantity: 2 }],
    });
    expect([both.status, both.body.error?.details?.issues?.[0]?.message]).toEqual([
      400,
      'At most 45.00 of this sale is owed on credit',
    ]);
  });
});

describe('migration 0031', () => {
  it('refuses a credit sale without its customer, written past the API', async () => {
    await receive(panadol.id, 'A', 10, 300);
    const shiftId = await openShift(almaz, 'Till 1');
    const almazId = (
      await db.selectFrom('app_user').select('id').where('username', '=', 'almaz').executeTakeFirstOrThrow()
    ).id;
    const code = await pgErrorCode(
      withTransaction(owner.db, async (tx) => {
        const id = randomUUID();
        await tx
          .insertInto('sale')
          .values({
            id,
            number: 'B01-SAL-2026-999999',
            branch_id: branchId,
            shift_id: shiftId,
            business_date: today(),
            subtotal: '5',
            tax_total: '0',
            rounding: '0',
            total: '5',
            idempotency_key: randomUUID(),
            request_hash: 'a'.repeat(64),
            created_by: almazId,
          })
          .execute();
        await tx
          .insertInto('sale_payment')
          .values({ sale_id: id, payment_method_id: methods.CREDIT!, amount: '5' })
          .execute();
      }),
    );
    expect(code).toBe('23514');
  });
});

describe('migration 0030', () => {
  it('never changes a void or a return, and refuses a return of a voided sale', async () => {
    await receive(panadol.id, 'A', 10, 300);
    await addStaff(db, 'clerk', {
      branchIds: [branchId],
      permissions: ['pos.sell', 'pos.void', 'pos.return', 'shift.own'],
    });
    const clerk = await signIn(app, 'clerk');
    await openShift(clerk, 'Till 1');
    const voided = (await sell(clerk, [{ unitId: panadol.tablet, quantity: 1 }], [cash('5')])).body as Sale;
    const kept = (await sell(clerk, [{ unitId: panadol.tablet, quantity: 1 }], [cash('5')])).body as Sale;
    expect((await as(app, clerk, 'post', `/sales/${voided.id}/void`).send({ reason: 'Wrong product' })).status).toBe(
      200,
    );
    const returned = await as(app, clerk, 'post', '/sale-returns').send({
      idempotencyKey: randomUUID(),
      saleId: kept.id,
      reason: 'Unopened',
      refund: { methodId: methods.CASH },
      lines: [{ lineNo: 1, quantity: 1 }],
    });
    expect(returned.status, JSON.stringify(returned.body)).toBe(201);

    expect(await pgErrorCode(db.updateTable('sale_void').set({ reason: 'X' }).execute())).toBe('42501');
    expect(await pgErrorCode(db.updateTable('sale_return').set({ reason: 'X' }).execute())).toBe('42501');
    for (const table of ['sale_void', 'sale_return_line_lot', 'sale_return_line', 'sale_return'] as const) {
      expect(await pgErrorCode(owner.db.deleteFrom(table).execute())).toBe('23001');
    }
    // A return of the voided sale, written past the API, does not add up.
    const line = await db
      .selectFrom('sale_line')
      .select('id')
      .where('sale_id', '=', voided.id)
      .executeTakeFirstOrThrow();
    const code = await pgErrorCode(
      withTransaction(owner.db, async (tx) => {
        const id = randomUUID();
        await tx
          .insertInto('sale_return')
          .values({
            id,
            number: 'B01-SRT-2026-999999',
            branch_id: branchId,
            sale_id: voided.id,
            shift_id: voided.shiftId,
            business_date: today(),
            reason: 'Past the API',
            refund_method_id: methods.CASH!,
            subtotal: '5',
            tax_total: '0',
            rounding: '0',
            total: '5',
            idempotency_key: randomUUID(),
            request_hash: 'x',
            created_by: managerId,
          })
          .execute();
        await tx
          .insertInto('sale_return_line')
          .values({
            sale_return_id: id,
            sale_line_id: line.id,
            quantity: 1,
            base_quantity: 1,
            amount: '5',
            tax_amount: '0',
            disposition: 'quarantine',
          })
          .execute();
      }),
    );
    expect(code).toBe('23514');
  });
});

describe('business day close', () => {
  let cashier: Signed;
  const closeDay = (who: Signed, businessDate: string, note?: string) =>
    as(app, who, 'post', '/day-close').send({ businessDate, ...(note ? { note } : {}) });
  const closeShift = (who: Signed, shiftId: string, denominations: Record<string, number>) =>
    as(app, who, 'post', `/shifts/${shiftId}/close`).send({ denominations });

  beforeEach(async () => {
    await addStaff(db, 'cashier', {
      branchIds: [branchId],
      permissions: ['pos.sell', 'pos.void', 'pos.return', 'shift.own'],
    });
    cashier = await signIn(app, 'cashier');
  });

  it('closes the day once its shifts are closed, with takings by method and references, and locks it', async () => {
    await receive(panadol.id, 'A', 100, 300);
    const shiftId = await openShift(cashier, 'Till 1');
    expect((await sell(cashier, [{ unitId: panadol.strip, quantity: 1 }], [cash('45', '50')])).status).toBe(201);
    const mobile = await sell(
      cashier,
      [{ unitId: panadol.tablet, quantity: 2 }],
      [{ methodId: methods.TELEBIRR!, amount: '10', reference: 'TX-9', payer: 'Abebe 0911223344' }],
    );
    const voided = await sell(cashier, [{ unitId: panadol.tablet, quantity: 1 }], [cash('5')]);
    expect(
      (await as(app, cashier, 'post', `/sales/${voided.body.id}/void`).send({ reason: 'Rang twice' })).status,
    ).toBe(200);
    const returned = await as(app, cashier, 'post', '/sale-returns').send({
      idempotencyKey: randomUUID(),
      saleId: mobile.body.id,
      reason: 'One too many',
      refund: { methodId: methods.TELEBIRR!, reference: 'TX-R1' },
      lines: [{ lineNo: 1, quantity: 1 }],
    });
    expect(returned.status, JSON.stringify(returned.body)).toBe(201);

    // An open shift keeps the day open.
    const early = await closeDay(manager, today());
    expect(early.status).toBe(409);
    expect(early.body.error).toMatchObject({
      code: 'DAY_NOT_CLOSABLE',
      details: { reason: 'open_shifts', shifts: [expect.stringMatching(/-SHF-/)] },
    });
    // 100 float + 45 cash kept (the 5 voided went back out of the drawer).
    expect((await closeShift(cashier, shiftId, { '100': 1, '10': 4, '5': 1 })).status).toBe(200);

    const report = await as(app, manager, 'get', '/day-close');
    expect(report.status, JSON.stringify(report.body)).toBe(200);
    expect(report.body).toMatchObject({
      businessDate: today(),
      status: 'open',
      closedThrough: null,
      close: null,
      sales: { count: 3, total: '60.00' },
      voids: { count: 1, total: '5.00' },
      returns: { count: 1, total: '5.00' },
      methods: [
        { method: { code: 'CASH' }, taken: '50.00', refunded: '5.00', net: '45.00' },
        { method: { code: 'TELEBIRR' }, taken: '10.00', refunded: '5.00', net: '5.00' },
      ],
      references: [
        {
          kind: 'sale',
          number: mobile.body.number,
          reference: 'TX-9',
          payer: 'Abebe 0911223344',
          amount: '10.00',
          method: { code: 'TELEBIRR' },
        },
        { kind: 'return', number: returned.body.number, reference: 'TX-R1', payer: null, amount: '-5.00' },
      ],
      shifts: [{ id: shiftId, status: 'closed', expectedCash: '145.00', countedCash: '145.00', variance: '0.00' }],
      cash: { expected: '145.00', counted: '145.00', variance: '0.00' },
    });

    expect((await closeDay(manager, addDays(today(), 1))).body.error).toMatchObject({ details: { reason: 'future' } });
    const closed = await closeDay(manager, today(), 'Counted with the owner');
    expect(closed.status, JSON.stringify(closed.body)).toBe(201);
    expect(closed.body).toMatchObject({
      status: 'closed',
      closedThrough: today(),
      close: { closedBy: { id: managerId }, note: 'Counted with the owner' },
      sales: { count: 3, total: '60.00' },
    });
    expect((await closeDay(manager, today())).body.error).toMatchObject({
      code: 'DAY_NOT_CLOSABLE',
      details: { reason: 'closed', closedThrough: today() },
    });
    const audited = await db
      .selectFrom('audit_event')
      .select('data')
      .where('action', '=', 'day.closed')
      .executeTakeFirstOrThrow();
    expect(audited.data).toMatchObject({ businessDate: today(), sales: { count: 3, total: '60.00' } });

    // What comes after the close goes to the next day; the closed day's report stays as it was.
    const tomorrow = addDays(today(), 1);
    const next = await as(app, cashier, 'post', '/shifts').send({
      drawerId: await drawer('Till 2'),
      openingFloat: '0',
    });
    expect(next.body.businessDate).toBe(tomorrow);
    const later = await sell(cashier, [{ unitId: panadol.tablet, quantity: 1 }], [cash('5')]);
    expect(later.body.businessDate).toBe(tomorrow);
    expect((await as(app, manager, 'get', `/day-close?date=${today()}`)).body).toMatchObject({
      sales: { count: 3 },
    });
    expect((await as(app, manager, 'get', `/day-close?date=${tomorrow}`)).body).toMatchObject({
      status: 'open',
      sales: { count: 1, total: '5.00' },
    });
    // A day before the last close is locked with it, though nobody closed it.
    expect((await as(app, manager, 'get', `/day-close?date=${addDays(today(), -3)}`)).body).toMatchObject({
      status: 'closed',
      close: null,
      sales: { count: 0, total: '0.00' },
    });
  });

  it('lets only managers close, and managers, finance and report readers read the day', async () => {
    expect((await closeDay(almaz, today())).status).toBe(403);
    expect((await as(app, almaz, 'get', '/day-close')).status).toBe(403);
    await addStaff(db, 'finance', { branchIds: [branchId], permissions: ['finance.manage'] });
    const finance = await signIn(app, 'finance');
    expect((await as(app, finance, 'get', '/day-close')).status).toBe(200);
    expect((await closeDay(finance, today())).status).toBe(403);
  });

  it('closes a day with nothing in it, and a shift opened at the same moment lands on one side of the close', async () => {
    const drawerId = await drawer('Till 1');
    const [opened, closed] = await Promise.all([
      as(app, cashier, 'post', '/shifts').send({ drawerId, openingFloat: '0' }),
      closeDay(manager, today()),
    ]);
    expect(opened.status, JSON.stringify(opened.body)).toBe(201);
    if (closed.status === 201) {
      expect(opened.body.businessDate).toBe(addDays(today(), 1));
    } else {
      expect(closed.body.error).toMatchObject({ code: 'DAY_NOT_CLOSABLE', details: { reason: 'open_shifts' } });
      expect(opened.body.businessDate).toBe(today());
    }
  });
});

describe('migration 0032', () => {
  it('refuses a document dated into a closed day, and a close out of order, written past the API', async () => {
    expect((await as(app, manager, 'post', '/day-close').send({ businessDate: today() })).status).toBe(201);
    const managerRow = { closed_by: managerId, branch_id: branchId };
    const drawerId = await drawer('Till 1');
    const almazId = (
      await db.selectFrom('app_user').select('id').where('username', '=', 'almaz').executeTakeFirstOrThrow()
    ).id;
    const shiftOn = (date: string) =>
      withTransaction(owner.db, (tx) =>
        tx
          .insertInto('shift')
          .values({
            number: `B01-SHF-2026-9${date.slice(-2)}`,
            branch_id: branchId,
            cash_drawer_id: drawerId,
            user_id: almazId,
            business_date: date,
            opening_float: '0',
          })
          .execute(),
      );
    expect(await pgErrorCode(shiftOn(today()))).toBe('23514');
    expect(await pgErrorCode(shiftOn(addDays(today(), -10)))).toBe('23514');
    await shiftOn(addDays(today(), 1));
    expect(
      await pgErrorCode(
        withTransaction(owner.db, (tx) =>
          tx
            .insertInto('day_close')
            .values({ ...managerRow, business_date: addDays(today(), -1) })
            .execute(),
        ),
      ),
    ).toBe('23514');
    expect(
      await pgErrorCode(
        db.updateTable('day_close').set({ note: 'changed' }).where('branch_id', '=', branchId).execute(),
      ),
    ).toBe('42501');
  });
});

describe('payment references (#122)', () => {
  type Approval = { username: string; pin: string; reason: string };
  const approval = (username: string): Approval => ({ username, pin: STAFF_PIN, reason: 'Customer paid twice' });
  const telebirr = (amount: string, reference: string, payer?: string): Payment => ({
    methodId: methods.TELEBIRR!,
    amount,
    reference,
    ...(payer ? { payer } : {}),
  });
  const sellWith = (payments: Payment[], extra: Record<string, unknown> = {}) =>
    as(app, almaz, 'post', '/sales').send({
      idempotencyKey: randomUUID(),
      lines: [{ unitId: panadol.tablet, quantity: 1 }],
      payments,
      ...extra,
    });
  const registry = () =>
    db
      .selectFrom('payment_reference')
      .select(['scope', 'reference', 'reference_key', 'document_type', 'document_number', 'override', 'approval_id'])
      .orderBy('created_at')
      .orderBy('id')
      .execute();

  beforeEach(async () => {
    await receive(panadol.id, 'A', 100, 300);
    await openShift(almaz, 'Till 1');
  });

  it('takes a reference once per method, without case or spacing, voided sales included', async () => {
    const first = await sellWith([telebirr('5', 'ck12 ab9', 'Abebe')]);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect((first.body as Sale).payments[0]).toMatchObject({ reference: 'ck12 ab9', payer: 'Abebe' });

    const again = await sellWith([telebirr('5', ' CK12AB9 ')]);
    expect([again.status, again.body.error?.code]).toEqual([409, 'PAYMENT_REFERENCE_USED']);
    expect(again.body.error.details).toEqual({
      reference: 'CK12AB9',
      field: ['body', 'payments', 0, 'reference'],
      document: { type: 'sale', number: first.body.number },
      permission: 'payments.reuse_reference',
    });

    // Another method keeps its own references.
    const bank = await sellWith([{ methodId: methods.BANK!, amount: '5', reference: 'CK12AB9' }]);
    expect(bank.status, JSON.stringify(bank.body)).toBe(201);

    // A voided sale keeps its reference.
    await addStaff(db, 'voider', { branchIds: [branchId], permissions: ['pos.void'] });
    const voider = await signIn(app, 'voider');
    expect((await as(app, voider, 'post', `/sales/${first.body.id}/void`).send({ reason: 'Wrong item' })).status).toBe(
      200,
    );
    expect((await sellWith([telebirr('5', 'ck12ab9')])).body.error?.code).toBe('PAYMENT_REFERENCE_USED');

    expect(await registry()).toEqual([
      expect.objectContaining({
        reference: 'ck12 ab9',
        reference_key: 'CK12AB9',
        document_type: 'sale',
        override: null,
      }),
      expect.objectContaining({ scope: `method:${methods.BANK}`, reference_key: 'CK12AB9', override: null }),
    ]);
    expect(await saleCount()).toBe(2);
  });

  it('takes a used reference again only with the approval of a user who may, recorded with the sale', async () => {
    await addStaff(db, 'boss', { branchIds: [branchId], roles: ['owner'], pin: true });
    await addStaff(db, 'deputy', { branchIds: [branchId], permissions: ['pos.discount'], pin: true });
    const first = await sellWith([telebirr('5', 'TX-1')]);
    expect(first.status).toBe(201);

    const refused = await sellWith([telebirr('5', 'TX-1')], { referenceApproval: approval('deputy') });
    expect([refused.status, refused.body.error?.details?.reason]).toEqual([403, 'not_permitted']);
    const self = await sellWith([telebirr('5', 'TX-1')], { referenceApproval: approval('almaz') });
    expect(self.body.error?.details?.reason).toBe('same_user');

    const key = randomUUID();
    const body = {
      idempotencyKey: key,
      lines: [{ unitId: panadol.tablet, quantity: 1 }],
      payments: [telebirr('5', 'tx-1')],
      referenceApproval: approval('boss'),
    };
    const approved = await as(app, almaz, 'post', '/sales').send(body);
    expect(approved.status, JSON.stringify(approved.body)).toBe(201);
    const rows = await registry();
    expect(rows.map((r) => [r.document_number, r.override, r.approval_id !== null])).toEqual([
      [first.body.number, null, false],
      [approved.body.number, 'approved', true],
    ]);
    const recorded = await db
      .selectFrom('approval')
      .select(['permission_code', 'subject_type', 'subject_id', 'reason', 'details'])
      .where('id', '=', rows[1]!.approval_id!)
      .executeTakeFirstOrThrow();
    expect(recorded).toEqual({
      permission_code: 'payments.reuse_reference',
      subject_type: 'sale',
      subject_id: approved.body.id,
      reason: 'Customer paid twice',
      details: { number: approved.body.number, references: ['tx-1'] },
    });
    const granted = await db
      .selectFrom('audit_event')
      .select('action')
      .where('seq', '>', mark)
      .where('action', '=', 'approval.granted')
      .execute();
    expect(granted).toHaveLength(1);

    // The same request again is the same sale: no reuse is refused, nothing is taken twice.
    const replay = await as(app, almaz, 'post', '/sales').send({ ...body, referenceApproval: undefined });
    expect([replay.status, replay.body.id]).toEqual([200, approved.body.id]);
    expect(await registry()).toHaveLength(2);
  });

  it('refuses a reference or a payer on cash, and a refund by a reference already taken', async () => {
    const withReference = await sellWith([{ ...cash('5'), reference: 'R-1' }]);
    expect([withReference.status, withReference.body.error?.details?.issues?.[0]?.path]).toEqual([
      400,
      ['body', 'payments', 0, 'reference'],
    ]);
    const withPayer = await sellWith([{ ...cash('5'), payer: 'Abebe' }]);
    expect([withPayer.status, withPayer.body.error?.details?.issues?.[0]?.path]).toEqual([
      400,
      ['body', 'payments', 0, 'payer'],
    ]);

    await addStaff(db, 'returner', { branchIds: [branchId], permissions: ['pos.return', 'shift.own'] });
    const returner = await signIn(app, 'returner');
    await openShift(returner, 'Till 2');
    const sale = await sellWith([telebirr('5', 'TX-5')]);
    const refund = (reference: string, methodId = methods.TELEBIRR!) =>
      as(app, returner, 'post', '/sale-returns').send({
        idempotencyKey: randomUUID(),
        saleId: sale.body.id,
        reason: 'Customer changed their mind',
        refund: { methodId, reference },
        lines: [{ lineNo: 1, quantity: 1 }],
      });
    const reused = await refund(' tx-5');
    expect([reused.status, reused.body.error?.code, reused.body.error?.details?.field]).toEqual([
      409,
      'PAYMENT_REFERENCE_USED',
      ['body', 'refund', 'reference'],
    ]);
    expect(reused.body.error.details.document).toEqual({ type: 'sale', number: sale.body.number });
    const cashRefund = await refund('R-2', methods.CASH!);
    expect([cashRefund.status, cashRefund.body.error?.details?.issues?.[0]?.path]).toEqual([
      400,
      ['body', 'refund', 'reference'],
    ]);
    const done = await refund('TX-R5');
    expect(done.status, JSON.stringify(done.body)).toBe(201);
    expect((await sellWith([telebirr('5', 'tx-r5')])).body.error?.details?.document).toEqual({
      type: 'sale_return',
      number: done.body.number,
    });
  });

  it('keeps the registry append-only for the API', async () => {
    await sellWith([telebirr('5', 'TX-8')]);
    expect(await pgErrorCode(db.updateTable('payment_reference').set({ reference: 'X' }).execute())).toBe('42501');
    expect(await pgErrorCode(db.deleteFrom('payment_reference').execute())).toBe('42501');
  });
});
