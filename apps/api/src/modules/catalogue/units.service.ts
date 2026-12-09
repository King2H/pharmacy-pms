import {
  internalBarcode,
  type AddBarcodeRequest,
  type CreateProductUnitRequest,
  type ProductUnit,
  type UpdateProductUnitRequest,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/audit.service.js';
import {
  barcodeExists,
  deleteBarcode,
  findUnit,
  findUnits,
  insertBarcode,
  insertUnit,
  lockProduct,
  nextInternalBarcodeNumber,
  productExists,
  unitFactors,
  updateUnit,
} from './units.repository.js';

function refuse(field: string, message: string): never {
  throw new ValidationError('The request is not valid', {
    issues: [{ path: ['body', field], message, code: 'custom' }],
  });
}

const isUniqueViolation = (error: unknown) => (error as { code?: string }).code === '23505';

const barcodeTaken = (barcode: string) =>
  new AppError('ALREADY_EXISTS', `The barcode ${barcode} is already used`, { field: 'barcode' });

async function unitOf(tx: Queryable, productId: string, unitId: string): Promise<ProductUnit> {
  const unit = await findUnit(tx, productId, unitId);
  if (!unit) throw new NotFoundError('No such unit of this product', { productId, unitId });
  return unit;
}

/** Use case: a product's units with their barcodes, largest first. */
export async function listUnits(db: Queryable, productId: string): Promise<ProductUnit[]> {
  if (!(await productExists(db, productId))) throw new NotFoundError('No such product', { productId });
  return findUnits(db, productId);
}

/**
 * Use case: a new unit. A product's first unit is its base unit (factor 1); no two units hold the same number
 * of base units. The factor is fixed once created.
 */
export async function createUnit(
  db: Queryable,
  actor: AuditActor,
  productId: string,
  input: CreateProductUnitRequest,
): Promise<ProductUnit> {
  return withTransaction(db, async (tx) => {
    if (!(await lockProduct(tx, productId))) throw new NotFoundError('No such product', { productId });
    const factors = await unitFactors(tx, productId);
    if (factors.length === 0 && input.factor !== 1)
      refuse('factor', 'The first unit is the base unit: it holds 1 base unit');
    if (factors.includes(input.factor)) {
      throw new AppError('ALREADY_EXISTS', `This product already has a unit of ${input.factor}`, { field: 'factor' });
    }
    const unitId = await insertUnit(tx, { ...input, productId, userId: actor.userId });
    const unit = await unitOf(tx, productId, unitId);
    await recordAuditEvent(tx, { actor, action: 'product_unit.created', entityId: unitId, data: { productId, unit } });
    return unit;
  });
}

/** Use case: rename a unit, change whether it is sold or bought, or (de)activate it. The base unit stays active. */
export async function updateUnitEntry(
  db: Queryable,
  actor: AuditActor,
  productId: string,
  unitId: string,
  input: UpdateProductUnitRequest,
): Promise<ProductUnit> {
  return withTransaction(db, async (tx) => {
    const before = await unitOf(tx, productId, unitId);
    if (before.factor === 1 && input.isActive === false) refuse('isActive', 'The base unit stays active');
    await updateUnit(tx, unitId, { ...input, userId: actor.userId });
    const after = await unitOf(tx, productId, unitId);
    await recordAuditEvent(tx, {
      actor,
      action: 'product_unit.updated',
      entityId: unitId,
      data: { productId, before: { ...before, barcodes: undefined }, after: { ...after, barcodes: undefined } },
    });
    return after;
  });
}

/**
 * Use case: a barcode for a unit, scanned or typed (checked: a GTIN's check digit), or the next internal
 * EAN-13. Barcodes are unique across the catalogue.
 */
export async function addBarcode(
  db: Queryable,
  actor: AuditActor,
  productId: string,
  unitId: string,
  input: AddBarcodeRequest,
): Promise<ProductUnit> {
  const given = 'barcode' in input ? input.barcode : undefined;
  try {
    return await withTransaction(db, async (tx) => {
      await unitOf(tx, productId, unitId);
      let barcode = given;
      if (barcode !== undefined) {
        if (await barcodeExists(tx, barcode)) throw barcodeTaken(barcode);
      } else {
        // Skip numbers someone already used by typing in an in-store code.
        do barcode = internalBarcode(await nextInternalBarcodeNumber(tx));
        while (await barcodeExists(tx, barcode));
      }
      const source = given === undefined ? 'internal' : 'manufacturer';
      await insertBarcode(tx, { unitId, barcode, source, userId: actor.userId });
      await recordAuditEvent(tx, {
        actor,
        action: 'barcode.added',
        entityId: unitId,
        data: { productId, barcode, source },
      });
      return unitOf(tx, productId, unitId);
    });
  } catch (error) {
    if (isUniqueViolation(error) && given !== undefined) throw barcodeTaken(given);
    throw error;
  }
}

/** Use case: remove a wrong barcode. Sales and stock refer to the unit, never to a barcode. */
export async function removeBarcode(
  db: Queryable,
  actor: AuditActor,
  productId: string,
  unitId: string,
  barcodeId: string,
): Promise<ProductUnit> {
  return withTransaction(db, async (tx) => {
    await unitOf(tx, productId, unitId);
    const removed = await deleteBarcode(tx, unitId, barcodeId);
    if (!removed) throw new NotFoundError('No such barcode on this unit', { unitId, barcodeId });
    await recordAuditEvent(tx, {
      actor,
      action: 'barcode.removed',
      entityId: unitId,
      data: { productId, barcode: removed.barcode, source: removed.source },
    });
    return unitOf(tx, productId, unitId);
  });
}
