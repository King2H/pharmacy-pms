import { randomUUID } from 'node:crypto';
import { addDays, businessDate, Money, type Sale } from '@pms/shared';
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
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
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
type Payment = { methodId: string; amount: string; reference?: string; tendered?: string };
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
    expect((await sell(almaz, strips, [{ methodId: methods.CREDIT!, amount: '135' }])).body.error).toMatchObject({
      details: { issues: [{ path: ['body', 'payments', 0, 'methodId'] }] },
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

  it('keeps the VAT included in standard-rated lines of a VAT-registered pharmacy, and none in exempt ones', async () => {
    await owner.db.updateTable('organization').set({ vat_registered: true, tin: '0012345678' }).execute();
    const ors = await product('ORS', { taxCategory: 'exempt' });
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

  it('tells the counter how cash totals round', async () => {
    expect((await as(app, almaz, 'get', '/counter/settings')).body).toEqual({ cashRounding: null });
    await writeSetting(db, { actor: SYSTEM_ACTOR, key: 'pos.cash_rounding', value: '0.50', branchId: null });
    expect((await as(app, almaz, 'get', '/counter/settings')).body).toEqual({ cashRounding: '0.50' });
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
