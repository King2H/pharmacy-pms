import type { CreateGenericRequest, Generic, PickListQuery, UpdateGenericRequest } from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { findGeneric, findGenerics, genericNameTaken, insertGeneric, updateGeneric } from './generics.repository.js';

const nameTaken = (innName: string) =>
  new AppError('ALREADY_EXISTS', `A generic named ${innName} already exists`, { field: 'innName' });

const isUniqueViolation = (error: unknown) => (error as { code?: string }).code === '23505';

/** Use case: generics by INN name: all of them, or those a picker searches for (#96). */
export async function listGenerics(db: Queryable, query?: PickListQuery): Promise<Generic[]> {
  return findGenerics(db, query);
}

/** Use case: a new generic. Its INN name is unique in any letter case. */
export async function createGeneric(db: Queryable, actor: AuditActor, input: CreateGenericRequest): Promise<Generic> {
  try {
    return await withTransaction(db, async (tx) => {
      if (await genericNameTaken(tx, input.innName)) throw nameTaken(input.innName);
      const id = await insertGeneric(tx, { ...input, userId: actor.userId });
      const generic = (await findGeneric(tx, id)) as Generic;
      await recordAuditEvent(tx, { actor, action: 'generic.created', entityId: id, data: { generic } });
      return generic;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw nameTaken(input.innName);
    throw error;
  }
}

/** Use case: correct a generic or (de)activate it. Generics are never deleted: products refer to them. */
export async function updateGenericEntry(
  db: Queryable,
  actor: AuditActor,
  id: string,
  input: UpdateGenericRequest,
): Promise<Generic> {
  try {
    return await withTransaction(db, async (tx) => {
      const before = await findGeneric(tx, id);
      if (!before) throw new NotFoundError('No such generic', { id });
      if (input.innName !== undefined && (await genericNameTaken(tx, input.innName, id))) {
        throw nameTaken(input.innName);
      }
      await updateGeneric(tx, id, { ...input, userId: actor.userId });
      const after = (await findGeneric(tx, id)) as Generic;
      await recordAuditEvent(tx, { actor, action: 'generic.updated', entityId: id, data: { before, after } });
      return after;
    });
  } catch (error) {
    if (isUniqueViolation(error) && input.innName !== undefined) throw nameTaken(input.innName);
    throw error;
  }
}
