import { addDays, businessDate } from '@pms/shared';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../app.js';
import { withTransaction } from '../../db/tx.js';
import { openTestDatabases, resetBusinessData, setupRequest } from '../../tests/fixtures.js';
import { addStaff, as, signIn, type Signed } from '../../tests/staff.js';
import { setupInstallation } from '../organization/organization.service.js';
import { allocateStock, type AllocationActor } from './fefo.service.js';
import { receiveStock, reconcileLedger } from './ledger.service.js';
import type { StockRestriction } from './stock.policy.js';

/**
 * The epic's matrix (FR-BAT-3): expired, recalled, blocked or quarantined stock leaves only by a return to the
 * supplier or a disposal. Every other document that takes stock out, or back onto the shelf, is refused, even for
 * the owner, who holds every permission.
 */
const { app: database, owner: ownerDb } = openTestDatabases({ max: 4 });
const db = database.db;
afterAll(async () => {
  await database.close();
  await ownerDb.close();
});

const OPENING = '00000000-0000-7000-8000-0000000000b1';
const SALE = '00000000-0000-7000-8000-0000000000b2';
let app: ReturnType<typeof createApp>;
let branchId: string;
let locations: Record<'sellable' | 'store' | 'quarantine', string>;
let owner: Signed;
let ownerActor: AllocationActor;
let manager: Signed;
let supplierId: string;
let categoryId: string;

const today = () => businessDate(new Date());

beforeEach(async () => {
  await resetBusinessData(ownerDb);
  const setup = await setupInstallation(db, setupRequest());
  branchId = setup.branch.id;
  locations = Object.fromEntries(setup.locations.map((l) => [l.kind, l.id])) as typeof locations;
  app = createApp({ db });
  const ownerId = await addStaff(db, 'owner', { branchIds: [branchId], roles: ['owner'], pin: true });
  owner = await signIn(app, 'owner');
  ownerActor = { userId: ownerId, branchId, ip: null, permissions: ['pos.sell', 'inventory.fefo_override'] };
  await addStaff(db, 'manager', { branchIds: [branchId], roles: ['inventory_manager'], pin: true });
  manager = await signIn(app, 'manager');
  supplierId = (await as(app, owner, 'post', '/suppliers').send({ name: 'Ethio Pharma Import' })).body.id as string;
  categoryId = (
    await db.selectFrom('product_category').select('id').where('code', '=', 'medicine').executeTakeFirstOrThrow()
  ).id;
});

interface Stock {
  productId: string;
  unitId: string;
  lotId: string;
  /** Where the held-back stock is. */
  at: string;
}

/** Ten capsules of a new product's lot, opening stock (so any supplier may take it back). */
async function stock(expiresInDays: number, at: string): Promise<Omit<Stock, 'at'> & { batchNo: string }> {
  const productId = (
    await as(app, owner, 'post', '/products').send({
      brandName: `Amoxil ${expiresInDays}`,
      categoryId,
      productClass: 'rx',
    })
  ).body.id as string;
  const unitId = (await as(app, owner, 'post', `/products/${productId}/units`).send({ nameEn: 'Capsule', factor: 1 }))
    .body.id as string;
  const batchNo = `AM${String(expiresInDays).replace('-', 'X')}`;
  const [lotId] = await withTransaction(db, (tx) =>
    receiveStock(tx, {
      branchId,
      businessDate: today(),
      docType: 'OPN',
      docId: OPENING,
      source: 'opening',
      movementType: 'opening',
      userId: null,
      lines: [
        {
          productId,
          batchNo,
          expiry: { date: addDays(today(), expiresInDays), precision: 'day' },
          mfgDate: null,
          locationId: at,
          baseQuantity: 10,
          unitCost: '2.0000',
        },
      ],
    }),
  );
  return { productId, unitId, lotId: lotId as string, batchNo };
}

const batchOf = async (lotId: string) =>
  (await db.selectFrom('lot').select('batch_id').where('id', '=', lotId).executeTakeFirstOrThrow()).batch_id;

/** How each kind of held-back stock comes about, and where it then is. */
const scenarios: Record<StockRestriction, () => Promise<Stock>> = {
  expired: async () => ({ ...(await stock(-3, locations.sellable)), at: locations.sellable }),
  blocked: async () => {
    const lot = await stock(300, locations.sellable);
    const blocked = await as(app, owner, 'post', `/batches/${await batchOf(lot.lotId)}/block`).send({
      reason: 'Discoloured capsules',
    });
    expect(blocked.status, JSON.stringify(blocked.body)).toBe(200);
    return { ...lot, at: locations.sellable };
  },
  recalled: async () => {
    const lot = await stock(300, locations.sellable);
    const recalled = await as(app, owner, 'post', '/recalls').send({
      productId: lot.productId,
      batchNos: [lot.batchNo],
      reference: 'EFDA/REC/2026/1',
      reason: 'Failed dissolution',
    });
    expect(recalled.status, JSON.stringify(recalled.body)).toBe(201);
    return { ...lot, at: locations.quarantine };
  },
  quarantined: async () => ({ ...(await stock(300, locations.quarantine)), at: locations.quarantine }),
};

const balance = async (lotId: string, locationId: string) =>
  (
    await db
      .selectFrom('stock_balance')
      .select('qty_on_hand')
      .where('lot_id', '=', lotId)
      .where('location_id', '=', locationId)
      .executeTakeFirst()
  )?.qty_on_hand ?? 0;

const sell = (productId: string, chosen?: { lotId: string; locationId: string }) =>
  withTransaction(db, (tx) =>
    allocateStock(tx, ownerActor, {
      branchId,
      today: today(),
      docType: 'SAL',
      docId: SALE,
      lines: [{ productId, quantity: 1, ...(chosen ? { chosen: { ...chosen, reason: 'Customer asked' } } : {}) }],
    }),
  ).catch((error: unknown) => error);

const adjustOut = (s: Stock, locationId: string) =>
  as(app, owner, 'post', '/stock-adjustments').send({
    reason: 'breakage',
    note: 'Dropped',
    lines: [{ lotId: s.lotId, locationId, productUnitId: s.unitId, quantity: -1 }],
  });

/** Drafts and posts a transfer; the status of the step that refused it, or of the post. */
async function transfer(who: Signed, s: Stock, from: string, to: string, quantity = 10) {
  const drafted = await as(app, who, 'post', '/stock-transfers').send({
    fromLocationId: from,
    toLocationId: to,
    lines: [{ lotId: s.lotId, productUnitId: s.unitId, quantity }],
  });
  if (drafted.status !== 201) return drafted.status;
  return (await as(app, who, 'post', `/stock-transfers/${drafted.body.id}/post`).send({})).status;
}

/** What a sale, an adjustment and a move back onto the shelf make of the stock where it is: all refused. */
async function expectNoWayOut(s: Stock, restriction: StockRestriction) {
  expect(await sell(s.productId)).toMatchObject({ code: 'INSUFFICIENT_STOCK', details: { available: 0 } });
  expect(await sell(s.productId, { lotId: s.lotId, locationId: s.at })).toMatchObject({
    code: 'LOT_NOT_SELLABLE',
    details: { restriction },
  });
  const adjusted = await adjustOut(s, s.at);
  expect(adjusted.status, JSON.stringify(adjusted.body)).toBe(400);
  const back = s.at === locations.sellable ? locations.store : locations.sellable;
  // The manager moves stock but does not decide on releases (batches.block); the lot's own state refuses the owner.
  expect(await transfer(manager, s, s.at, back)).not.toBe(200);
  if (restriction !== 'quarantined') expect(await transfer(owner, s, s.at, back)).not.toBe(200);
}

describe('held-back stock leaves only by a return to the supplier or a disposal', () => {
  it('lets good stock out by the same documents, so the refusals below are the rule and not the requests', async () => {
    const good: Stock = { ...(await stock(300, locations.sellable)), at: locations.sellable };
    expect(await sell(good.productId)).toEqual([[expect.objectContaining({ lotId: good.lotId, quantity: 1 })]]);
    expect(await sell(good.productId, { lotId: good.lotId, locationId: good.at })).toHaveLength(1);
    const adjusted = await adjustOut(good, good.at);
    expect(adjusted.status, JSON.stringify(adjusted.body)).toBe(201);
    expect(await transfer(manager, good, good.at, locations.store, 9)).toBe(200);
    expect(await balance(good.lotId, locations.store)).toBe(9);
  });

  it.each(['expired', 'blocked', 'recalled', 'quarantined'] as const)('%s stock', async (restriction) => {
    const s = await scenarios[restriction]();
    expect(await balance(s.lotId, s.at)).toBe(10);
    await expectNoWayOut(s, restriction);

    // Off the shelf it may go, only into Quarantine; there it is just as stuck.
    const held: Stock = { ...s, at: locations.quarantine };
    if (s.at !== locations.quarantine) {
      expect(await transfer(manager, s, s.at, locations.quarantine)).toBe(200);
      await expectNoWayOut(held, restriction);
    }
    expect(await balance(s.lotId, locations.quarantine)).toBe(10);

    const returned = await as(app, owner, 'post', '/supplier-returns').send({
      supplierId,
      reason: 'expired',
      lines: [{ lotId: s.lotId, locationId: locations.quarantine, quantity: 4 }],
    });
    expect(returned.status, JSON.stringify(returned.body)).toBe(201);
    const disposed = await as(app, owner, 'post', '/disposals').send({
      method: 'incineration',
      witnesses: [
        { name: 'Almaz Tesfaye', role: 'Pharmacist' },
        { name: 'Dawit Bekele', role: 'Authority inspector' },
      ],
      lines: [{ lotId: s.lotId, locationId: locations.quarantine, quantity: 6 }],
    });
    expect(disposed.status, JSON.stringify(disposed.body)).toBe(201);
    expect(await balance(s.lotId, locations.quarantine)).toBe(0);
    expect(await reconcileLedger(db)).toEqual([]);
  });
});
