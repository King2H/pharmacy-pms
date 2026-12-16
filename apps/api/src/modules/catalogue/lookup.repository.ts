import type { ProductClass, TaxCategory } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** A product's unit, with what another module needs to take a line of stock in it (#51). */
export interface UnitRef {
  productId: string;
  internalCode: string;
  brandName: string;
  productActive: boolean;
  unitId: string;
  nameEn: string;
  nameAm: string | null;
  factor: number;
  unitActive: boolean;
  unitPurchasable: boolean;
}

export interface UnitLookup {
  /** Every unit of the products named by code or by one of the barcodes. */
  units: UnitRef[];
  /** The unit each known barcode is printed on. */
  barcodes: { barcode: string; unitId: string }[];
}

/** Products by internal code and units by barcode, in two queries whatever the number of rows (imports). */
export async function lookupUnits(
  db: Queryable,
  input: { codes: readonly string[]; barcodes: readonly string[] },
): Promise<UnitLookup> {
  const barcodes =
    input.barcodes.length === 0
      ? []
      : await db
          .selectFrom('product_barcode as b')
          .innerJoin('product_unit as u', 'u.id', 'b.product_unit_id')
          .select(['b.barcode', 'b.product_unit_id as unitId', 'u.product_id as productId'])
          .where(sql<boolean>`b.barcode = any(${[...input.barcodes]}::text[])`)
          .execute();
  const productIds = [...new Set(barcodes.map((row) => row.productId))];
  if (input.codes.length === 0 && productIds.length === 0) return { units: [], barcodes: [] };
  const units = await db
    .selectFrom('product_unit as u')
    .innerJoin('product as p', 'p.id', 'u.product_id')
    .select([
      'p.id as productId',
      'p.internal_code as internalCode',
      'p.brand_name as brandName',
      'p.is_active as productActive',
      'u.id as unitId',
      'u.name_en as nameEn',
      'u.name_am as nameAm',
      'u.factor',
      'u.is_active as unitActive',
      'u.is_purchasable as unitPurchasable',
    ])
    .where(sql<boolean>`(p.internal_code = any(${[...input.codes]}::text[]) OR p.id = any(${productIds}::uuid[]))`)
    .orderBy('p.id')
    .orderBy('u.factor')
    .execute();
  return { units, barcodes: barcodes.map(({ barcode, unitId }) => ({ barcode, unitId })) };
}

function unitRefs(db: Queryable) {
  return db
    .selectFrom('product_unit as u')
    .innerJoin('product as p', 'p.id', 'u.product_id')
    .select([
      'p.id as productId',
      'p.internal_code as internalCode',
      'p.brand_name as brandName',
      'p.is_active as productActive',
      'u.id as unitId',
      'u.name_en as nameEn',
      'u.name_am as nameAm',
      'u.factor',
      'u.is_active as unitActive',
      'u.is_purchasable as unitPurchasable',
    ]);
}

/** The units with these ids (unknown ids are left out). */
export async function unitsByIds(db: Queryable, unitIds: readonly string[]): Promise<UnitRef[]> {
  if (unitIds.length === 0) return [];
  return unitRefs(db)
    .where(sql<boolean>`u.id = any(${[...unitIds]}::uuid[])`)
    .execute();
}

/** Every unit of these products, smallest first. */
export async function unitsOfProducts(db: Queryable, productIds: readonly string[]): Promise<UnitRef[]> {
  if (productIds.length === 0) return [];
  return unitRefs(db)
    .where(sql<boolean>`p.id = any(${[...productIds]}::uuid[])`)
    .orderBy('p.id')
    .orderBy('u.factor')
    .execute();
}

/** A unit as the counter sells it (#87): with what decides whether and how it may be sold. */
export interface SaleUnitRef {
  productId: string;
  internalCode: string;
  brandName: string;
  productActive: boolean;
  productClass: ProductClass;
  /** The generic the product is a brand of, if any: a prescription item naming it is dispensed with it (#112). */
  genericId: string | null;
  taxCategory: TaxCategory;
  unitId: string;
  nameEn: string;
  nameAm: string | null;
  factor: number;
  unitActive: boolean;
  unitSellable: boolean;
}

function saleUnitRefs(db: Queryable) {
  return db
    .selectFrom('product_unit as u')
    .innerJoin('product as p', 'p.id', 'u.product_id')
    .select([
      'p.id as productId',
      'p.internal_code as internalCode',
      'p.brand_name as brandName',
      'p.is_active as productActive',
      sql<ProductClass>`p.product_class`.as('productClass'),
      'p.generic_id as genericId',
      // Today's; a sale applies the one in force on its business date (`taxCategoriesOn`).
      sql<TaxCategory>`product_tax_category_on(p.id, current_date)`.as('taxCategory'),
      'u.id as unitId',
      'u.name_en as nameEn',
      'u.name_am as nameAm',
      'u.factor',
      'u.is_active as unitActive',
      'u.is_sellable as unitSellable',
    ]);
}

/** The units with these ids, for a sale (unknown ids are left out). */
export async function saleUnitsByIds(db: Queryable, unitIds: readonly string[]): Promise<SaleUnitRef[]> {
  if (unitIds.length === 0) return [];
  return saleUnitRefs(db)
    .where(sql<boolean>`u.id = any(${[...unitIds]}::uuid[])`)
    .execute();
}

/** Every unit of these products, smallest first, for the counter. */
export async function saleUnitsOfProducts(db: Queryable, productIds: readonly string[]): Promise<SaleUnitRef[]> {
  if (productIds.length === 0) return [];
  return saleUnitRefs(db)
    .where(sql<boolean>`p.id = any(${[...productIds]}::uuid[])`)
    .orderBy('p.id')
    .orderBy('u.factor')
    .execute();
}

/** Each product's tax category in force on `day` (#129): a document applies the one of its business date. */
export async function taxCategoriesOn(
  db: Queryable,
  productIds: readonly string[],
  day: string,
): Promise<Map<string, TaxCategory>> {
  if (productIds.length === 0) return new Map();
  const { rows } = await sql<{ productId: string; category: TaxCategory }>`
    SELECT id AS "productId", product_tax_category_on(id, ${day}::date) AS category
      FROM product WHERE id = any(${[...productIds]}::uuid[])
  `.execute(db);
  return new Map(rows.map((row) => [row.productId, row.category]));
}
