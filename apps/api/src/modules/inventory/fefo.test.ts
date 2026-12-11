import { addDays, businessDate } from '@pms/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn } from '../../tests/staff.js';
import { setupInstallation } from '../organization/organization.service.js';
import { allocateStock, type AllocationActor, type AllocationLine } from './fefo.service.js';
import { postMovements, receiveStock, reconcileLedger } from './ledger.service.js';

const { app: database, owner } = openTestDatabases({ max: 6 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await owner.close();
});

const SALE = '00000000-0000-7000-8000-0000000000a1';
let branchId: string;
let locations: Record<'sellable' | 'store' | 'quarantine', string>;
let pharmacist: AllocationActor;
let technician: AllocationActor;
let amoxil: string;
let panadol: string;
let mark: string;

const today = () => businessDate(new Date());

/** A lot of `quantity` base units expiring `days` from today, received `ago` days ago. */
const receive = (
  productId: string,
  batchNo: string,
  quantity: number,
  days: number,
  at = locations.sellable,
  ago = 0,
) =>
  withTransaction(
    db,
    async (tx) =>
      (
        await receiveStock(tx, {
          branchId,
          businessDate: addDays(today(), -ago),
          docType: 'OPN',
          docId: SALE,
          source: 'opening',
          movementType: 'opening',
          userId: pharmacist.userId,
          lines: [
            {
              productId,
              batchNo,
              expiry: { date: addDays(today(), days), precision: 'day' },
              mfgDate: null,
              locationId: at,
              baseQuantity: quantity,
              unitCost: '2.0000',
            },
          ],
        })
      )[0] as string,
  );

/** Allocates and posts the sale movements in one transaction, as the POS will. */
const sell = (actor: AllocationActor, lines: AllocationLine[], tx?: Queryable) => {
  const run = async (t: Queryable) => {
    const allocations = await allocateStock(t, actor, { branchId, today: today(), docType: 'SAL', docId: SALE, lines });
    await postMovements(
      t,
      allocations.flat().map((a) => ({
        branchId,
        lotId: a.lotId,
        locationId: a.locationId,
        qtyDelta: -a.quantity,
        movementType: 'sale',
        unitCost: a.unitCost,
        docType: 'SAL',
        docId: SALE,
        docLineId: null,
        businessDate: today(),
      })),
      actor.userId,
    );
    return allocations;
  };
  return tx ? run(tx) : withTransaction(db, run);
};

const balance = async (lotId: string, locationId = locations.sellable) =>
  (
    await db
      .selectFrom('stock_balance')
      .select('qty_on_hand')
      .where('lot_id', '=', lotId)
      .where('location_id', '=', locationId)
      .executeTakeFirst()
  )?.qty_on_hand ?? 0;

const overrides = () =>
  db
    .selectFrom('audit_event')
    .select(['user_id', 'entity_id', 'data'])
    .where('seq', '>', mark)
    .where('action', '=', 'stock.fefo_override')
    .orderBy('seq')
    .execute();

const actorOf = (userId: string, permissions: string[]): AllocationActor => ({
  userId,
  branchId,
  ip: null,
  permissions,
});

beforeEach(async () => {
  await resetBusinessData(owner);
  const setup = await setupInstallation(db, setupRequest());
  branchId = setup.branch.id;
  locations = Object.fromEntries(setup.locations.map((l) => [l.kind, l.id])) as typeof locations;
  const app = createApp({ db });
  const pharmacistId = await addStaff(db, 'pharmacist', { branchIds: [branchId], roles: ['pharmacist'] });
  pharmacist = actorOf(pharmacistId, ['pos.sell', 'inventory.fefo_override']);
  const technicianId = await addStaff(db, 'technician', { branchIds: [branchId], roles: ['technician'] });
  technician = actorOf(technicianId, ['pos.sell']);
  await addStaff(db, 'manager', { branchIds: [branchId], roles: ['inventory_manager'] });
  const manager = await signIn(app, 'manager');
  const categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
  const product = async (brandName: string) =>
    (await as(app, manager, 'post', '/products').send({ brandName, categoryId, productClass: 'otc' })).body
      .id as string;
  amoxil = await product('Amoxil 500');
  panadol = await product('Panadol');
  mark = (await db.selectFrom('audit_head').select('seq').executeTakeFirstOrThrow()).seq as string;
});

describe('FEFO allocation in a sale', () => {
  it('sells the first to expire first, across lots, and never from the store', async () => {
    const late = await receive(amoxil, 'LATE', 30, 300);
    const soon = await receive(amoxil, 'SOON', 10, 60);
    const store = await receive(amoxil, 'STORE', 50, 30, locations.store);

    const [lines] = await sell(technician, [{ productId: amoxil, quantity: 15 }]);
    expect(lines).toEqual([
      { lotId: soon, locationId: locations.sellable, quantity: 10, unitCost: '2.0000' },
      { lotId: late, locationId: locations.sellable, quantity: 5, unitCost: '2.0000' },
    ]);
    expect([await balance(soon), await balance(late), await balance(store, locations.store)]).toEqual([0, 25, 50]);

    const short = await sell(technician, [{ productId: amoxil, quantity: 26 }]).catch((e: unknown) => e);
    expect(short).toMatchObject({ code: 'INSUFFICIENT_STOCK', details: { line: 0, requested: 26, available: 25 } });
    expect(await balance(late)).toBe(25);
    expect(await reconcileLedger(db)).toEqual([]);
  });

  it('lets lines of the same product share what is there, and serves several products in one sale', async () => {
    const soon = await receive(amoxil, 'SOON', 4, 60);
    const late = await receive(amoxil, 'LATE', 4, 300);
    const tablets = await receive(panadol, 'P1', 20, 200);
    const [first, second, third] = await sell(technician, [
      { productId: amoxil, quantity: 3 },
      { productId: panadol, quantity: 2 },
      { productId: amoxil, quantity: 3 },
    ]);
    expect(first?.map((a) => [a.lotId, a.quantity])).toEqual([[soon, 3]]);
    expect(second?.map((a) => [a.lotId, a.quantity])).toEqual([[tablets, 2]]);
    expect(third?.map((a) => [a.lotId, a.quantity])).toEqual([
      [soon, 1],
      [late, 2],
    ]);
  });

  it('takes a chosen sellable lot with permission and a reason, and logs the override', async () => {
    const soon = await receive(amoxil, 'SOON', 10, 60);
    const opened = await receive(amoxil, 'OPENED', 3, 300);
    const chosen = { lotId: opened, locationId: locations.sellable, reason: 'The opened strip in hand' };

    const refused = await sell(technician, [{ productId: amoxil, quantity: 2, chosen }]).catch((e: unknown) => e);
    expect(refused).toMatchObject({ code: 'FORBIDDEN', details: { permission: 'inventory.fefo_override' } });
    const blank = await sell(pharmacist, [
      { productId: amoxil, quantity: 2, chosen: { ...chosen, reason: ' ' } },
    ]).catch((e: unknown) => e);
    expect(blank).toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(await overrides()).toEqual([]);

    const [lines] = await sell(pharmacist, [{ productId: amoxil, quantity: 5, chosen }]);
    expect(lines?.map((a) => [a.lotId, a.quantity])).toEqual([
      [opened, 3],
      [soon, 2],
    ]);
    const [logged] = await overrides();
    expect(logged).toMatchObject({
      user_id: pharmacist.userId,
      entity_id: opened,
      data: {
        productId: amoxil,
        docType: 'SAL',
        docId: SALE,
        quantity: 3,
        fefoLotId: soon,
        reason: 'The opened strip in hand',
      },
    });

    // Choosing the lot FEFO picks anyway is no override: no permission needed, nothing logged.
    const [plain] = await sell(technician, [
      { productId: amoxil, quantity: 1, chosen: { lotId: soon, locationId: locations.sellable, reason: '' } },
    ]);
    expect(plain).toEqual([{ lotId: soon, locationId: locations.sellable, quantity: 1, unitCost: '2.0000' }]);
    expect(await overrides()).toHaveLength(1);
  });

  it('never lets anyone choose a lot that cannot be sold', async () => {
    await receive(amoxil, 'GOOD', 10, 300);
    const expired = await receive(amoxil, 'OLD', 5, -1, locations.sellable, 30);
    const store = await receive(amoxil, 'STORE', 5, 100, locations.store);
    const held = await receive(amoxil, 'HELD', 5, 100, locations.quarantine);
    const choose = (lotId: string, locationId: string) =>
      sell(pharmacist, [
        { productId: amoxil, quantity: 1, chosen: { lotId, locationId, reason: 'Customer asked' } },
      ]).catch((e: unknown) => e);
    expect(await choose(expired, locations.sellable)).toMatchObject({
      code: 'LOT_NOT_SELLABLE',
      details: { restriction: 'expired' },
    });
    expect(await choose(store, locations.store)).toMatchObject({ details: { restriction: 'not_sellable_location' } });
    expect(await choose(held, locations.quarantine)).toMatchObject({ details: { restriction: 'quarantined' } });
    expect(await choose(store, locations.sellable)).toMatchObject({ details: { restriction: 'no_stock' } });
    expect([await balance(expired), await balance(held, locations.quarantine)]).toEqual([5, 5]);
  });

  it('lets only one of two counters selling the last unit at the same time have it', async () => {
    const last = await receive(amoxil, 'LAST', 1, 100);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let firstAllocated!: () => void;
    const allocated = new Promise<void>((resolve) => (firstAllocated = resolve));

    const first = withTransaction(db, async (tx) => {
      const result = await sell(technician, [{ productId: amoxil, quantity: 1 }], tx);
      firstAllocated();
      await held; // The first counter has not committed yet.
      return result;
    });
    await allocated;
    const second = sell(pharmacist, [{ productId: amoxil, quantity: 1 }]).catch((e: unknown) => e);
    // The second waits for the first's lock; give it time to be waiting before the first commits.
    await new Promise((resolve) => setTimeout(resolve, 200));
    release();

    const [sold] = await first;
    expect(sold?.[0]).toMatchObject({ lotId: last, quantity: 1 });
    expect(await second).toMatchObject({ code: 'INSUFFICIENT_STOCK', details: { available: 0 } });
    expect(await balance(last)).toBe(0);
  });
});
