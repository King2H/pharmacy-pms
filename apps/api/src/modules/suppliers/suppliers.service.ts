import type {
  CreateSupplierRequest,
  Supplier,
  SupplierListResponse,
  SupplierQuery,
  UpdateSupplierRequest,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import {
  findSupplier,
  findSuppliers,
  insertSupplier,
  nextSupplierCodes,
  supplierTaken,
  updateSupplier,
  type SupplierKey,
} from './suppliers.repository.js';

const LABELS: Record<SupplierKey, string> = { code: 'code', name: 'name', tin: 'TIN' };

const taken = (key: SupplierKey, value: string) =>
  new AppError('ALREADY_EXISTS', `A supplier with this ${LABELS[key]} already exists: ${value}`, { field: key });

/** The unique index a concurrent insert or update ran into, as the field it guards. */
function takenByConstraint(error: unknown): SupplierKey | null {
  const { code, constraint } = error as { code?: string; constraint?: string };
  if (code !== '23505') return null;
  if (constraint === 'supplier_name_key') return 'name';
  if (constraint === 'supplier_tin_key') return 'tin';
  if (constraint === 'supplier_code_key') return 'code';
  return null;
}

async function refuseTaken(
  tx: Queryable,
  values: Partial<Record<SupplierKey, string | null | undefined>>,
  exceptId?: string,
): Promise<void> {
  for (const key of ['code', 'name', 'tin'] as const) {
    const value = values[key];
    if (value && (await supplierTaken(tx, key, value, exceptId))) throw taken(key, value);
  }
}

/** Use case: suppliers by name, filtered and a page at a time. */
export async function listSuppliers(db: Queryable, query: SupplierQuery): Promise<SupplierListResponse> {
  return findSuppliers(db, query);
}

export async function getSupplier(db: Queryable, id: string): Promise<Supplier> {
  const supplier = await findSupplier(db, id);
  if (!supplier) throw new NotFoundError('No such supplier', { id });
  return supplier;
}

/**
 * Use case: a new supplier. Code, name (in any letter case) and TIN are unique. Without a code it gets the next
 * of the S00001 series, skipping numbers someone typed in as their own code.
 */
export async function createSupplier(
  db: Queryable,
  actor: AuditActor,
  input: CreateSupplierRequest,
): Promise<Supplier> {
  try {
    return await withTransaction(db, async (tx) => {
      await refuseTaken(tx, input);
      let code = input.code;
      if (code === undefined) {
        do [code] = (await nextSupplierCodes(tx, 1)) as [string];
        while (await supplierTaken(tx, 'code', code));
      }
      const id = await insertSupplier(tx, { ...input, code }, actor.userId);
      const supplier = (await findSupplier(tx, id)) as Supplier;
      await recordAuditEvent(tx, { actor, action: 'supplier.created', entityId: id, data: { supplier } });
      return supplier;
    });
  } catch (error) {
    const key = takenByConstraint(error);
    if (key) throw taken(key, String(key === 'code' ? input.code : input[key]));
    throw error;
  }
}

/** Use case: correct a supplier's details or (de)activate it. Suppliers are never deleted: documents refer to them. */
export async function updateSupplierEntry(
  db: Queryable,
  actor: AuditActor,
  id: string,
  input: UpdateSupplierRequest,
): Promise<Supplier> {
  try {
    return await withTransaction(db, async (tx) => {
      const before = await findSupplier(tx, id);
      if (!before) throw new NotFoundError('No such supplier', { id });
      await refuseTaken(tx, { name: input.name, tin: input.tin }, id);
      await updateSupplier(tx, id, { ...input, userId: actor.userId });
      const after = (await findSupplier(tx, id)) as Supplier;
      await recordAuditEvent(tx, { actor, action: 'supplier.updated', entityId: id, data: { before, after } });
      return after;
    });
  } catch (error) {
    const key = takenByConstraint(error);
    if (key === 'name' || key === 'tin') throw taken(key, String(input[key]));
    throw error;
  }
}
