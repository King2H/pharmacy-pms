import {
  REFERENCE_KINDS,
  referenceCodeProblem,
  type CreateReferenceEntryRequest,
  type ReferenceEntry,
  type ReferenceKind,
  type UpdateReferenceEntryRequest,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/audit.service.js';
import { entryCodeExists, findEntries, findEntry, insertEntry, updateEntry } from './reference.repository.js';

/** Use case: every entry of one list, active or not, by English name. */
export async function listReferenceEntries(db: Queryable, kind: ReferenceKind): Promise<ReferenceEntry[]> {
  return findEntries(db, kind);
}

const isUniqueViolation = (error: unknown) => (error as { code?: string }).code === '23505';

/** Use case: a new entry. The code is fixed once created; a duplicate answers ALREADY_EXISTS. */
export async function createReferenceEntry(
  db: Queryable,
  actor: AuditActor,
  kind: ReferenceKind,
  input: CreateReferenceEntryRequest,
): Promise<ReferenceEntry> {
  const problem = referenceCodeProblem(kind, input.code);
  if (problem) {
    throw new ValidationError('The request is not valid', {
      issues: [{ path: ['body', 'code'], message: problem, code: 'invalid_format' }],
    });
  }
  const duplicate = () =>
    new AppError('ALREADY_EXISTS', `An entry with code ${input.code} already exists`, { field: 'code' });
  try {
    return await withTransaction(db, async (tx) => {
      if (await entryCodeExists(tx, kind, input.code)) throw duplicate();
      const id = await insertEntry(tx, kind, { ...input, userId: actor.userId });
      const entry = (await findEntry(tx, kind, id)) as ReferenceEntry;
      await recordAuditEvent(tx, {
        actor,
        action: 'reference.created',
        entityType: REFERENCE_KINDS[kind].table,
        entityId: id,
        data: { kind, entry },
      });
      return entry;
    });
  } catch (error) {
    // Two people adding the same code at once: the second insert breaks the unique constraint.
    if (isUniqueViolation(error)) throw duplicate();
    throw error;
  }
}

/** Use case: rename an entry or (de)activate it. Entries are never deleted: products and history refer to them. */
export async function updateReferenceEntry(
  db: Queryable,
  actor: AuditActor,
  kind: ReferenceKind,
  id: string,
  input: UpdateReferenceEntryRequest,
): Promise<ReferenceEntry> {
  return withTransaction(db, async (tx) => {
    const before = await findEntry(tx, kind, id);
    if (!before) throw new NotFoundError('No such entry', { kind, id });
    await updateEntry(tx, kind, id, { ...input, userId: actor.userId });
    const after = (await findEntry(tx, kind, id)) as ReferenceEntry;
    await recordAuditEvent(tx, {
      actor,
      action: 'reference.updated',
      entityType: REFERENCE_KINDS[kind].table,
      entityId: id,
      data: { kind, before, after },
    });
    return after;
  });
}
