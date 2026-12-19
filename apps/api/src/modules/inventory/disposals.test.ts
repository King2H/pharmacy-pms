import {
  addDays,
  businessDate,
  Money,
  type Disposal,
  type DisposalListResponse,
  type QuarantineLot,
} from '@pms/shared';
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
let mark: string;

const today = () => businessDate(new Date());
const OPENING = '00000000-0000-7000-8000-000000000001';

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
  await addStaff(db, 'auditor', { branchIds: [branchId], roles: ['auditor'] });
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
  ).body.id as string;
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

/** A new lot of `quantity` base units at 2.50 each, expiring `days` from today. */
const receive = async (quantity: number, days: number, batchNo: string, locationId: string) =>
  (
    await withTransaction(db, (tx) =>
      receiveStock(tx, {
        branchId,
        businessDate: today(),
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
  )?.qty_on_hand;

const witnesses = [
  { name: 'Almaz Tesfaye', role: 'Pharmacist' },
  { name: 'Dawit Bekele', role: 'Authority inspector' },
];

const dispose = (who: Signed, body: Record<string, unknown>) =>
  as(app, who, 'post', '/disposals').send({ method: 'incineration', witnesses, ...body });

describe('stock in Quarantine', () => {
  it('lists what waits there and why, first to expire first; costs only with costs.view', async () => {
    const expired = await receive(40, -3, 'EXP1', locations.quarantine);
    const held = await receive(10, 200, 'HELD1', locations.quarantine);
    await receive(100, 300, 'GOOD1', locations.sellable);

    const seen = await as(app, manager, 'get', '/quarantine-stock');
    expect(seen.status).toBe(200);
    const lots = seen.body.lots as QuarantineLot[];
    expect(lots.map((lot) => [lot.lotId, lot.batchNo, lot.reason, lot.quantity, lot.unitCost])).toEqual([
      [expired, 'EXP1', 'expired', 40, '2.5000'],
      [held, 'HELD1', 'held', 10, '2.5000'],
    ]);
    expect(lots[0]!.receivedFrom).toMatchObject({ type: 'OPN', id: OPENING });
    expect(lots[0]!.location.kind).toBe('quarantine');

    const pharmacistSees = (await as(app, pharmacist, 'get', '/quarantine-stock')).body.lots as QuarantineLot[];
    expect(pharmacistSees.map((lot) => lot.unitCost)).toEqual([null, null]);
    expect((await as(app, cashier, 'get', '/quarantine-stock')).status).toBe(403);
  });
});

describe('disposals', () => {
  it('destroys stock in Quarantine with witnesses, numbered, at lot cost, never changed', async () => {
    const expired = await receive(40, -3, 'EXP1', locations.quarantine);
    const recalled = await receive(12, 100, 'RCL1', locations.quarantine);

    const posted = await dispose(pharmacist, {
      authorityReference: 'EFDA/123/2026',
      note: 'Burnt at the municipal incinerator',
      lines: [
        { lotId: expired, locationId: locations.quarantine, quantity: 40 },
        { lotId: recalled, locationId: locations.quarantine, quantity: 5 },
      ],
    });
    expect(posted.status, JSON.stringify(posted.body)).toBe(201);
    const disposal = posted.body as Disposal;
    expect(disposal).toMatchObject({
      number: `${setupRequest().branch.code}-DSP-${today().slice(0, 4)}-000001`,
      method: 'incineration',
      disposedOn: today(),
      businessDate: today(),
      authorityReference: 'EFDA/123/2026',
      witnesses,
      quantity: 45,
      value: null,
      createdBy: 'pharmacist Bekele',
    });
    expect(disposal.lines.map((line) => [line.lot.batchNo, line.quantity, line.unitCost])).toEqual([
      ['EXP1', 40, null],
      ['RCL1', 5, null],
    ]);
    expect(await balance(expired, locations.quarantine)).toBe(0);
    expect(await balance(recalled, locations.quarantine)).toBe(7);
    const movements = await db
      .selectFrom('stock_movement')
      .select(['movement_type', 'qty_delta', 'doc_type', 'unit_cost'])
      .where('doc_id', '=', disposal.id)
      .orderBy('qty_delta')
      .execute();
    expect(movements).toEqual([
      { movement_type: 'disposal', qty_delta: -40, doc_type: 'DSP', unit_cost: '2.5000' },
      { movement_type: 'disposal', qty_delta: -5, doc_type: 'DSP', unit_cost: '2.5000' },
    ]);
    expect(await reconcileLedger(db)).toEqual([]);

    const withCost = (await as(app, manager, 'get', `/disposals/${disposal.id}`)).body as Disposal;
    expect(withCost.value).toBe('112.5000');
    expect(withCost.lines.map((line) => line.value)).toEqual(['100.0000', '12.5000']);
    const list = await as(app, auditor, 'get', '/disposals');
    expect(list.body).toMatchObject({ total: 1, disposals: [{ id: disposal.id, lines: 2, value: '112.5000' }] });

    const [event] = await db
      .selectFrom('audit_event')
      .select(['entity_id', 'data'])
      .where('seq', '>', mark)
      .where('action', '=', 'disposal.posted')
      .orderBy('seq')
      .execute();
    expect(event).toMatchObject({
      entity_id: disposal.id,
      data: { number: disposal.number, lines: 2, baseUnits: 45, value: '112.50' },
    });

    const batchId = disposal.lines[0]!.lot.batchId;
    const trace = (await as(app, pharmacist, 'get', `/batches/${batchId}`)).body;
    expect(
      trace.movements.map((m: { movementType: string; document: { number: string | null } }) => [
        m.movementType,
        m.document.number,
      ]),
    ).toContainEqual(['disposal', disposal.number]);

    const change = await pgErrorCode(
      owner.db.updateTable('disposal').set({ note: 'x' }).where('id', '=', disposal.id).execute(),
    );
    expect(change).toBe('23001');
  });

  it('lists the disposals of a period, with totals that agree with the ledger (#140)', async () => {
    const first = await receive(10, -30, 'OLD1', locations.quarantine);
    const second = await receive(6, -3, 'NEW1', locations.quarantine);
    const earlier = await dispose(pharmacist, {
      disposedOn: addDays(today(), -20),
      lines: [{ lotId: first, locationId: locations.quarantine, quantity: 10 }],
    });
    expect(earlier.status, JSON.stringify(earlier.body)).toBe(201);
    const later = await dispose(pharmacist, {
      lines: [{ lotId: second, locationId: locations.quarantine, quantity: 4 }],
    });
    expect(later.status, JSON.stringify(later.body)).toBe(201);

    // What the ledger took out with the disposals listed: base units and their value at lot cost.
    const ledger = async (ids: string[]) => {
      const rows = await db
        .selectFrom('stock_movement')
        .select(['qty_delta', 'unit_cost'])
        .where('movement_type', '=', 'disposal')
        .where('doc_id', 'in', ids)
        .execute();
      return {
        quantity: -rows.reduce((sum, row) => sum + row.qty_delta, 0),
        value: Money.sum(rows.map((row) => Money.of(row.unit_cost).times(-row.qty_delta))).toFixed(2),
      };
    };

    const all = (await as(app, manager, 'get', '/disposals').expect(200)).body as DisposalListResponse;
    expect(all.total).toBe(2);
    expect(all.totals).toEqual(await ledger(all.disposals.map((disposal) => disposal.id)));
    expect(all.totals).toEqual({ quantity: 14, value: '35.00' });

    const day = today();
    const period = (await as(app, manager, 'get', `/disposals?from=${day}&to=${day}`).expect(200))
      .body as DisposalListResponse;
    expect(period.disposals.map((disposal) => disposal.id)).toEqual([(later.body as Disposal).id]);
    expect(period.totals).toEqual(await ledger([(later.body as Disposal).id]));
    expect(period.totals).toEqual({ quantity: 4, value: '10.00' });

    // Without costs.view, no value; a period that ends before it starts is refused.
    const pharmacistView = (await as(app, pharmacist, 'get', '/disposals').expect(200)).body as DisposalListResponse;
    expect(pharmacistView.totals).toEqual({ quantity: 14, value: null });
    await as(app, manager, 'get', `/disposals?from=${day}&to=${addDays(day, -1)}`).expect(400);
  });

  it('takes only stock in Quarantine, only what is there, with two witnesses and a known method', async () => {
    const atCounter = await receive(30, 200, 'SELL1', locations.sellable);
    const held = await receive(10, -5, 'EXP1', locations.quarantine);
    const line = { lotId: held, locationId: locations.quarantine, quantity: 10 };

    const notHeld = await dispose(pharmacist, {
      lines: [{ lotId: atCounter, locationId: locations.sellable, quantity: 1 }],
    });
    expect(notHeld.status).toBe(400);
    expect(notHeld.body.error.details.issues[0].path).toEqual(['body', 'lines', 0, 'locationId']);

    const tooMuch = await dispose(pharmacist, { lines: [{ ...line, quantity: 11 }] });
    expect(tooMuch.body.error.details.issues[0]).toMatchObject({
      path: ['body', 'lines', 0, 'quantity'],
      message: 'Only 10 base units of this lot are in this location',
    });

    const oneWitness = await dispose(pharmacist, { witnesses: [witnesses[0]], lines: [line] });
    expect(oneWitness.status).toBe(400);
    const sameTwice = await dispose(pharmacist, { witnesses: [witnesses[0], witnesses[0]], lines: [line] });
    expect(sameTwice.body.error.details.issues[0].path).toEqual(['body', 'witnesses', 1, 'name']);
    const other = await dispose(pharmacist, { method: 'other', lines: [line] });
    expect(other.body.error.details.issues[0].path).toEqual(['body', 'methodNote']);
    const future = await dispose(pharmacist, { disposedOn: addDays(today(), 1), lines: [line] });
    expect(future.body.error.details.issues[0].path).toEqual(['body', 'disposedOn']);
    const twice = await dispose(pharmacist, { lines: [line, line] });
    expect(twice.body.error.details.issues[0].path).toEqual(['body', 'lines', 1, 'lotId']);

    expect((await dispose(cashier, { lines: [line] })).status).toBe(403);
    expect((await dispose(auditor, { lines: [line] })).status).toBe(403);
    expect((await as(app, cashier, 'get', '/disposals')).status).toBe(403);
    expect(await balance(held, locations.quarantine)).toBe(10);

    const earlier = await dispose(manager, { disposedOn: addDays(today(), -2), lines: [line] });
    expect(earlier.status).toBe(201);
    expect(earlier.body.disposedOn).toBe(addDays(today(), -2));
  });
});
