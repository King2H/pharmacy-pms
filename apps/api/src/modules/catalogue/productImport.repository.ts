import { sql } from 'kysely';
import { TAX_RULES_START } from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import type { ProductColumns } from './products.repository.js';
import { insertFirstTaxCategories } from './taxCategories.repository.js';

/** Of these internal codes, the ones products already have. */
export async function takenProductCodes(db: Queryable, codes: readonly string[]): Promise<Set<string>> {
  if (codes.length === 0) return new Set();
  const rows = await db
    .selectFrom('product')
    .select('internal_code')
    .where('internal_code', '=', sql<string>`ANY(${[...codes]}::text[])`)
    .execute();
  return new Set(rows.map((row) => row.internal_code));
}

/** What tells products apart for the import's similarity check, for every product. */
export async function productIdentities(db: Queryable) {
  return db
    .selectFrom('product')
    .select([
      'internal_code as internalCode',
      'brand_name as brandName',
      sql<string | null>`trim_scale(strength_value)::text`.as('strengthValue'),
      sql<string | null>`strength_unit`.as('strengthUnit'),
      'strength_text as strengthText',
      'dosage_form_id as dosageFormId',
    ])
    .execute();
}

/** The next `count` codes of the P000001 series, in one round trip. */
export async function nextProductCodes(db: Queryable, count: number): Promise<string[]> {
  if (count === 0) return [];
  const { rows } = await sql<{ code: string }>`
    SELECT 'P' || lpad(nextval('product_code_seq')::text, 6, '0') AS code FROM generate_series(1, ${count})`.execute(
    db,
  );
  return rows.map((row) => row.code);
}

const BATCH = 1000;

/** Adds products a thousand at a time; how many were added. */
export async function insertProducts(
  db: Queryable,
  products: readonly (Omit<ProductColumns, 'isActive'> & { internalCode: string; taxCategory: string })[],
  userId: string | null,
): Promise<number> {
  let added = 0;
  for (let start = 0; start < products.length; start += BATCH) {
    const rows = await db
      .insertInto('product')
      .values(
        products.slice(start, start + BATCH).map((product) => ({
          internal_code: product.internalCode,
          brand_name: product.brandName,
          generic_id: product.genericId,
          strength_value: product.strengthValue,
          strength_unit: product.strengthUnit,
          strength_text: product.strengthText,
          dosage_form_id: product.dosageFormId,
          route_id: product.routeId,
          category_id: product.categoryId,
          therapeutic_class_id: product.therapeuticClassId,
          manufacturer_id: product.manufacturerId,
          country_id: product.countryId,
          storage_condition_id: product.storageConditionId,
          product_class: product.productClass,
          controlled_schedule: product.controlledSchedule,
          efda_reg_no: product.efdaRegNo,
          created_by: userId,
          updated_by: userId,
        })),
      )
      .returning(['id', 'internal_code'])
      .execute();
    const categories = new Map(products.map((product) => [product.internalCode, product.taxCategory]));
    await insertFirstTaxCategories(
      db,
      rows.map((row) => ({ productId: row.id, category: categories.get(row.internal_code) as string })),
      TAX_RULES_START,
      userId,
    );
    added += rows.length;
  }
  return added;
}
