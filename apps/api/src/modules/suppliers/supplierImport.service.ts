import {
  searchKey,
  type SupplierImportReport,
  type SupplierImportRequest,
  type SupplierImportResult,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { planSupplierImport, type SupplierLookups } from './supplierImport.policy.js';
import { insertSuppliers, nextSupplierCodes, supplierIdentities } from './suppliers.repository.js';

async function lookups(db: Queryable): Promise<SupplierLookups> {
  const existing = await supplierIdentities(db);
  return {
    codes: new Set(existing.map((supplier) => supplier.code)),
    names: new Set(existing.map((supplier) => searchKey(supplier.name))),
    tins: new Set(existing.flatMap((supplier) => supplier.tin ?? [])),
  };
}

/** Use case: the dry run. Every row is checked as the import would check it; nothing is written. */
export async function checkSupplierImport(db: Queryable, input: SupplierImportRequest): Promise<SupplierImportReport> {
  return planSupplierImport(input.rows, await lookups(db)).report;
}

/**
 * Use case: the import. The rows are checked again, against the suppliers as they are now, and imported in one
 * transaction only if no row has an error; otherwise nothing is written and the report says why. Suppliers without
 * a code get the next ones of the S00001 series.
 */
export async function importSuppliers(
  db: Queryable,
  actor: AuditActor,
  input: SupplierImportRequest,
): Promise<SupplierImportResult> {
  return withTransaction(db, async (tx) => {
    const known = await lookups(tx);
    const plan = planSupplierImport(input.rows, known);
    if (plan.report.rowsWithErrors > 0) {
      throw new AppError('IMPORT_NOT_VALID', 'Some rows have errors, so nothing was imported', {
        report: plan.report,
      });
    }
    const given = new Set(plan.suppliers.flatMap((supplier) => supplier.code ?? []));
    const codes = await freeCodes(
      tx,
      plan.suppliers.filter((supplier) => supplier.code === null).length,
      (code) => known.codes.has(code) || given.has(code),
    );
    const suppliers = plan.suppliers.map((supplier) => ({
      ...supplier,
      code: supplier.code ?? (codes.shift() as string),
    }));
    const imported = await insertSuppliers(tx, suppliers, actor.userId);
    await recordAuditEvent(tx, {
      actor,
      action: 'supplier.imported',
      data: { fileName: input.fileName ?? null, imported, codes: suppliers.map((supplier) => supplier.code) },
    });
    return { imported };
  });
}

/** The next `count` codes of the series that no supplier has and no row of the file gives. */
async function freeCodes(tx: Queryable, count: number, taken: (code: string) => boolean): Promise<string[]> {
  const codes: string[] = [];
  while (codes.length < count)
    codes.push(...(await nextSupplierCodes(tx, count - codes.length)).filter((code) => !taken(code)));
  return codes;
}
