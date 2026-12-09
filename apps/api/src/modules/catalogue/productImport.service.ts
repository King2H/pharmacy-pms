import {
  PRODUCT_REFERENCE_FIELDS,
  searchKey,
  type ProductImportReport,
  type ProductImportRequest,
  type ProductImportResult,
  type ProductReferenceField,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/audit.service.js';
import { findGenerics, insertGeneric } from './generics.repository.js';
import {
  entriesByName,
  entryCode,
  planImport,
  similarityKey,
  type EntryRef,
  type ImportLookups,
  type ImportPlan,
} from './productImport.policy.js';
import { insertProducts, nextProductCodes, productIdentities, takenProductCodes } from './productImport.repository.js';
import { findEntries, insertEntry } from './reference.repository.js';

/** What the catalogue holds that the rows are checked against. */
async function lookups(
  db: Queryable,
  input: ProductImportRequest,
  creatable: ImportLookups['creatable'],
): Promise<ImportLookups> {
  const generics = new Map(
    (await findGenerics(db)).map((generic) => [
      searchKey(generic.innName),
      { id: generic.id, isActive: generic.isActive, atcCode: generic.atcCode },
    ]),
  );
  const references = {} as ImportLookups['references'];
  for (const [field, kind] of Object.entries(PRODUCT_REFERENCE_FIELDS)) {
    const entries = await findEntries(db, kind);
    references[field as ProductReferenceField] = entriesByName(
      entries.map((entry) => ({ ...entry, names: [entry.nameEn, entry.nameAm] })),
    );
  }
  const codes = input.rows.flatMap((row) => (row.internal_code ? [row.internal_code.trim().toUpperCase()] : []));
  const existingProducts = new Map<string, string>();
  for (const product of await productIdentities(db)) existingProducts.set(similarityKey(product), product.internalCode);
  return {
    generics,
    references,
    existingCodes: await takenProductCodes(db, codes),
    existingProducts,
    creatable,
  };
}

const keys = (names: readonly string[]) => new Set(names.map((name) => searchKey(name)));

/** Use case: the dry run. Every row is checked as the import would check it; nothing is written. */
export async function checkProductImport(db: Queryable, input: ProductImportRequest): Promise<ProductImportReport> {
  const plan = planImport(input.rows, await lookups(db, input, { generics: 'any', manufacturers: 'any' }));
  return plan.report;
}

/**
 * Use case: the import. The rows are checked again, against the catalogue as it is now, and imported in one
 * transaction only if no row has an error; otherwise nothing is written and the report says why. New generics
 * and manufacturers are created only if the request names them. Products without a code get the next ones of
 * the P000001 series.
 */
export async function importProducts(
  db: Queryable,
  actor: AuditActor,
  input: ProductImportRequest,
): Promise<ProductImportResult> {
  return withTransaction(db, async (tx) => {
    const plan = planImport(
      input.rows,
      await lookups(tx, input, {
        generics: keys(input.create.generics),
        manufacturers: keys(input.create.manufacturers),
      }),
    );
    if (plan.report.rowsWithErrors > 0) {
      throw new AppError('IMPORT_NOT_VALID', 'Some rows have errors, so nothing was imported', {
        report: plan.report,
      });
    }

    const created = await createEntries(tx, actor, plan);
    const resolve = (ref: EntryRef, ids: Map<string, string>) =>
      ref === null ? null : 'id' in ref ? ref.id : (ids.get(ref.create) as string);

    const given = new Set(plan.products.flatMap((product) => product.internalCode ?? []));
    const codes = await freeCodes(tx, plan.products.filter((product) => product.internalCode === null).length, given);
    const products = plan.products.map(({ row: _row, generic, manufacturer, internalCode, ...product }) => ({
      ...product,
      internalCode: internalCode ?? (codes.shift() as string),
      genericId: resolve(generic, created.generics),
      manufacturerId: resolve(manufacturer, created.manufacturers),
    }));
    const imported = await insertProducts(tx, products, actor.userId);

    await recordAuditEvent(tx, {
      actor,
      action: 'product.imported',
      data: {
        fileName: input.fileName ?? null,
        imported,
        codes: products.map((product) => product.internalCode),
        createdGenerics: plan.newGenerics.map((entry) => entry.name),
        createdManufacturers: plan.newManufacturers.map((entry) => entry.name),
      },
    });
    return { imported, createdGenerics: created.generics.size, createdManufacturers: created.manufacturers.size };
  });
}

/** The new generics and manufacturers, by search key to their ids. */
async function createEntries(tx: Queryable, actor: AuditActor, plan: ImportPlan) {
  const generics = new Map<string, string>();
  for (const generic of plan.newGenerics) {
    generics.set(
      generic.key,
      await insertGeneric(tx, { innName: generic.name, atcCode: generic.atcCode, notes: null, userId: actor.userId }),
    );
  }
  const manufacturers = new Map<string, string>();
  if (plan.newManufacturers.length > 0) {
    const taken = new Set((await findEntries(tx, 'manufacturers')).map((entry) => entry.code));
    for (const manufacturer of plan.newManufacturers) {
      const code = entryCode(manufacturer.name, taken);
      manufacturers.set(
        manufacturer.key,
        await insertEntry(tx, 'manufacturers', {
          code,
          nameEn: manufacturer.name,
          nameAm: manufacturer.name,
          userId: actor.userId,
        }),
      );
    }
  }
  return { generics, manufacturers };
}

/** The next `count` codes of the series that are neither in the file nor typed in earlier as someone's own. */
async function freeCodes(tx: Queryable, count: number, inFile: Set<string>): Promise<string[]> {
  const codes: string[] = [];
  while (codes.length < count) {
    const next = await nextProductCodes(tx, count - codes.length);
    const taken = await takenProductCodes(tx, next);
    codes.push(...next.filter((code) => !taken.has(code) && !inFile.has(code)));
  }
  return codes;
}
