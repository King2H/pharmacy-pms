import {
  PRODUCT_REFERENCE_FIELDS,
  REFERENCE_KINDS,
  type Product,
  type ProductQuery,
  type ProductReferenceField,
} from '@pms/shared';
import { sql, type RawBuilder } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** The product columns behind each reference field. */
export const REFERENCE_COLUMNS = {
  dosageFormId: 'dosage_form_id',
  routeId: 'route_id',
  categoryId: 'category_id',
  therapeuticClassId: 'therapeutic_class_id',
  manufacturerId: 'manufacturer_id',
  countryId: 'country_id',
  storageConditionId: 'storage_condition_id',
} as const satisfies Record<ProductReferenceField, string>;

/** A reference attribute as {id, code, nameEn, nameAm}, or null. */
function reference(field: ProductReferenceField): RawBuilder<unknown> {
  const table = REFERENCE_KINDS[PRODUCT_REFERENCE_FIELDS[field]].table;
  return sql`(SELECT jsonb_build_object('id', r.id, 'code', r.code, 'nameEn', r.name_en, 'nameAm', r.name_am)
    FROM ${sql.table(table)} r WHERE r.id = ${sql.ref(`product.${REFERENCE_COLUMNS[field]}`)})`;
}

function productQuery(db: Queryable) {
  return db
    .selectFrom('product')
    .leftJoin('generic', 'generic.id', 'product.generic_id')
    .select([
      'product.id',
      'product.internal_code as internalCode',
      'product.brand_name as brandName',
      sql<Product['generic']>`CASE WHEN generic.id IS NULL THEN NULL
        ELSE jsonb_build_object('id', generic.id, 'innName', generic.inn_name) END`.as('generic'),
      // Stored as numeric(14,4): shown without trailing zeros ("500", "0.5").
      sql<string | null>`trim_scale(product.strength_value)::text`.as('strengthValue'),
      sql<Product['strengthUnit']>`product.strength_unit`.as('strengthUnit'),
      'product.strength_text as strengthText',
      reference('dosageFormId').as('dosageForm'),
      reference('routeId').as('route'),
      reference('categoryId').as('category'),
      reference('therapeuticClassId').as('therapeuticClass'),
      reference('manufacturerId').as('manufacturer'),
      reference('countryId').as('country'),
      reference('storageConditionId').as('storageCondition'),
      sql<Product['productClass']>`product.product_class`.as('productClass'),
      sql<Product['controlledSchedule']>`product.controlled_schedule`.as('controlledSchedule'),
      sql<Product['taxCategory']>`product.tax_category`.as('taxCategory'),
      'product.efda_reg_no as efdaRegNo',
      'product.is_active as isActive',
    ]);
}

export async function findProduct(db: Queryable, id: string): Promise<Product | undefined> {
  return (await productQuery(db).where('product.id', '=', id).executeTakeFirst()) as Product | undefined;
}

/** A LIKE pattern matching the text anywhere, its own % and _ taken literally. */
const containing = (text: string) => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;

export async function findProducts(
  db: Queryable,
  query: ProductQuery,
): Promise<{ products: Product[]; total: number }> {
  let filtered = productQuery(db);
  if (query.search) {
    const pattern = containing(query.search);
    filtered = filtered.where((eb) =>
      eb.or([
        eb('product.brand_name', 'ilike', pattern),
        eb('product.internal_code', 'ilike', pattern),
        eb('product.efda_reg_no', 'ilike', pattern),
        eb('generic.inn_name', 'ilike', pattern),
      ]),
    );
  }
  if (query.categoryId) filtered = filtered.where('product.category_id', '=', query.categoryId);
  if (query.productClass) filtered = filtered.where('product.product_class', '=', query.productClass);
  if (query.status !== 'all') filtered = filtered.where('product.is_active', '=', query.status === 'active');

  const [products, count] = await Promise.all([
    filtered
      .orderBy(sql`lower(product.brand_name)`)
      .orderBy('product.internal_code')
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .execute(),
    filtered
      .clearSelect()
      .select((eb) => eb.fn.countAll<string>().as('total'))
      .executeTakeFirstOrThrow(),
  ]);
  return { products: products as Product[], total: Number(count.total) };
}

/** Whether a reference entry exists, and whether it is active; undefined when there is no such entry. */
export async function referenceIsActive(
  db: Queryable,
  field: ProductReferenceField,
  id: string,
): Promise<boolean | undefined> {
  const table = REFERENCE_KINDS[PRODUCT_REFERENCE_FIELDS[field]].table;
  const row = await db.selectFrom(table).select('is_active').where('id', '=', id).executeTakeFirst();
  return row?.is_active;
}

export async function genericIsActive(db: Queryable, id: string): Promise<boolean | undefined> {
  return (await db.selectFrom('generic').select('is_active').where('id', '=', id).executeTakeFirst())?.is_active;
}

export async function productCodeExists(db: Queryable, code: string): Promise<boolean> {
  const row = await db.selectFrom('product').select('id').where('internal_code', '=', code).executeTakeFirst();
  return row !== undefined;
}

/** The next code of the P000001 series (numbers past 999999 get longer). */
export async function nextProductCode(db: Queryable): Promise<string> {
  const { rows } = await sql<{
    code: string;
  }>`SELECT 'P' || lpad(nextval('product_code_seq')::text, 6, '0') AS code`.execute(db);
  return (rows[0] as { code: string }).code;
}

export interface ProductColumns {
  brandName: string;
  genericId: string | null;
  strengthValue: string | null;
  strengthUnit: string | null;
  strengthText: string | null;
  dosageFormId: string | null;
  routeId: string | null;
  categoryId: string;
  therapeuticClassId: string | null;
  manufacturerId: string | null;
  countryId: string | null;
  storageConditionId: string | null;
  productClass: string;
  controlledSchedule: string | null;
  taxCategory: string;
  efdaRegNo: string | null;
  isActive: boolean;
}

function columns(values: Partial<ProductColumns>) {
  const map = {
    brandName: 'brand_name',
    genericId: 'generic_id',
    strengthValue: 'strength_value',
    strengthUnit: 'strength_unit',
    strengthText: 'strength_text',
    ...REFERENCE_COLUMNS,
    productClass: 'product_class',
    controlledSchedule: 'controlled_schedule',
    taxCategory: 'tax_category',
    efdaRegNo: 'efda_reg_no',
    isActive: 'is_active',
  } as const satisfies Record<keyof ProductColumns, string>;
  return Object.fromEntries(
    Object.entries(values)
      .filter(([key, value]) => key in map && value !== undefined)
      .map(([key, value]) => [map[key as keyof ProductColumns], value]),
  );
}

export async function insertProduct(
  db: Queryable,
  product: Omit<ProductColumns, 'isActive'> & { internalCode: string; userId: string | null },
): Promise<string> {
  const row = await db
    .insertInto('product')
    .values({
      ...columns(product),
      category_id: product.categoryId,
      brand_name: product.brandName,
      product_class: product.productClass,
      internal_code: product.internalCode,
      created_by: product.userId,
      updated_by: product.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function updateProduct(
  db: Queryable,
  id: string,
  changes: Partial<ProductColumns> & { userId: string | null },
): Promise<void> {
  await db
    .updateTable('product')
    .set({ ...columns(changes), updated_by: changes.userId })
    .where('id', '=', id)
    .execute();
}
