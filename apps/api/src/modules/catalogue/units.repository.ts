import type { Barcode, ProductUnit } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** Locks the product row: unit changes of one product happen one at a time. False if there is no such product. */
export async function lockProduct(db: Queryable, productId: string): Promise<boolean> {
  const row = await db.selectFrom('product').select('id').where('id', '=', productId).forUpdate().executeTakeFirst();
  return row !== undefined;
}

export async function productExists(db: Queryable, productId: string): Promise<boolean> {
  return (await db.selectFrom('product').select('id').where('id', '=', productId).executeTakeFirst()) !== undefined;
}

function unitQuery(db: Queryable) {
  return db.selectFrom('product_unit as u').select([
    'u.id',
    'u.name_en as nameEn',
    'u.name_am as nameAm',
    'u.factor',
    'u.is_sellable as isSellable',
    'u.is_purchasable as isPurchasable',
    'u.is_active as isActive',
    sql<Barcode[]>`coalesce((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'barcode', b.barcode,
          'source', b.source) ORDER BY b.created_at, b.barcode)
        FROM product_barcode b WHERE b.product_unit_id = u.id), '[]'::jsonb)`.as('barcodes'),
  ]);
}

export async function findUnits(db: Queryable, productId: string): Promise<ProductUnit[]> {
  return unitQuery(db).where('u.product_id', '=', productId).orderBy('u.factor', 'desc').execute();
}

/** The unit, only if it belongs to the product. */
export async function findUnit(db: Queryable, productId: string, unitId: string): Promise<ProductUnit | undefined> {
  return unitQuery(db).where('u.product_id', '=', productId).where('u.id', '=', unitId).executeTakeFirst();
}

export async function unitFactors(db: Queryable, productId: string): Promise<number[]> {
  const rows = await db.selectFrom('product_unit').select('factor').where('product_id', '=', productId).execute();
  return rows.map((row) => row.factor);
}

export async function insertUnit(
  db: Queryable,
  unit: {
    productId: string;
    nameEn: string;
    nameAm: string | null;
    factor: number;
    isSellable: boolean;
    isPurchasable: boolean;
    userId: string | null;
  },
): Promise<string> {
  const row = await db
    .insertInto('product_unit')
    .values({
      product_id: unit.productId,
      name_en: unit.nameEn,
      name_am: unit.nameAm,
      factor: unit.factor,
      is_sellable: unit.isSellable,
      is_purchasable: unit.isPurchasable,
      created_by: unit.userId,
      updated_by: unit.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function updateUnit(
  db: Queryable,
  unitId: string,
  changes: {
    nameEn?: string;
    nameAm?: string | null;
    isSellable?: boolean;
    isPurchasable?: boolean;
    isActive?: boolean;
    userId: string | null;
  },
): Promise<void> {
  await db
    .updateTable('product_unit')
    .set({
      ...(changes.nameEn !== undefined ? { name_en: changes.nameEn } : {}),
      ...(changes.nameAm !== undefined ? { name_am: changes.nameAm } : {}),
      ...(changes.isSellable !== undefined ? { is_sellable: changes.isSellable } : {}),
      ...(changes.isPurchasable !== undefined ? { is_purchasable: changes.isPurchasable } : {}),
      ...(changes.isActive !== undefined ? { is_active: changes.isActive } : {}),
      updated_by: changes.userId,
    })
    .where('id', '=', unitId)
    .execute();
}

export async function barcodeExists(db: Queryable, barcode: string): Promise<boolean> {
  const row = await db.selectFrom('product_barcode').select('id').where('barcode', '=', barcode).executeTakeFirst();
  return row !== undefined;
}

export async function nextInternalBarcodeNumber(db: Queryable): Promise<number> {
  const { rows } = await sql<{ n: string }>`SELECT nextval('internal_barcode_seq') AS n`.execute(db);
  return Number((rows[0] as { n: string }).n);
}

export async function insertBarcode(
  db: Queryable,
  barcode: { unitId: string; barcode: string; source: 'manufacturer' | 'internal'; userId: string | null },
): Promise<string> {
  const row = await db
    .insertInto('product_barcode')
    .values({
      product_unit_id: barcode.unitId,
      barcode: barcode.barcode,
      source: barcode.source,
      created_by: barcode.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function deleteBarcode(db: Queryable, unitId: string, barcodeId: string): Promise<Barcode | undefined> {
  const row = await db
    .deleteFrom('product_barcode')
    .where('id', '=', barcodeId)
    .where('product_unit_id', '=', unitId)
    .returning(['id', 'barcode', 'source'])
    .executeTakeFirst();
  return row as Barcode | undefined;
}
