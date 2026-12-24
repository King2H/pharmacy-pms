import type { AddPatientAllergyRequest, AllergyRecord, RemovePatientAllergyRequest } from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { findGeneric } from '../catalogue/index.js';
import { noKnownRefusal, statusAfterEntries } from './allergies.policy.js';
import {
  countCurrentAllergies,
  findCurrentAllergy,
  findCurrentAllergyToGeneric,
  findPatient,
  insertAllergy,
  lockAllergyStatus,
  markAllergyRemoved,
  setAllergyStatus,
} from './patients.repository.js';

/**
 * The allergy record of a patient (#160, CA-04 §4.1). Every change is audited with what kind of change it was, not
 * the substance or reaction: those are health information, and the audit log is read by people who may not see
 * patient records. Changes of one patient go one at a time (the patient row is locked).
 */

async function lockedPatient(tx: Queryable, patientId: string) {
  const patient = await lockAllergyStatus(tx, patientId);
  if (!patient) throw new NotFoundError('No such patient', { id: patientId });
  return patient;
}

async function recordOf(tx: Queryable, patientId: string): Promise<AllergyRecord> {
  return ((await findPatient(tx, patientId)) as { allergyRecord: AllergyRecord }).allergyRecord;
}

/** Use case: record an allergy entry, coded (a generic of the catalogue) or uncoded (free text, never matched). */
export async function addAllergy(
  db: Queryable,
  actor: AuditActor,
  patientId: string,
  input: AddPatientAllergyRequest,
): Promise<AllergyRecord> {
  return withTransaction(db, async (tx) => {
    const before = await lockedPatient(tx, patientId);
    if (input.genericId !== undefined) {
      if (!(await findGeneric(tx, input.genericId))) {
        throw new NotFoundError('No such generic', { genericId: input.genericId });
      }
      if (await findCurrentAllergyToGeneric(tx, patientId, input.genericId)) {
        throw new AppError('ALREADY_EXISTS', 'The patient already has an entry for this generic', {
          field: 'genericId',
        });
      }
    }
    const userId = actor.userId as string;
    const id = await insertAllergy(tx, patientId, input, userId);
    await setAllergyStatus(tx, patientId, 'recorded', userId);
    await recordAuditEvent(tx, {
      actor,
      action: 'patient.allergy_added',
      entityId: patientId,
      data: { allergyId: id, coded: input.genericId !== undefined, severity: input.severity, from: before.status },
    });
    return recordOf(tx, patientId);
  });
}

/** Use case: remove an entry made in error, with the reason; it stays on file. */
export async function removeAllergy(
  db: Queryable,
  actor: AuditActor,
  patientId: string,
  allergyId: string,
  input: RemovePatientAllergyRequest,
): Promise<AllergyRecord> {
  return withTransaction(db, async (tx) => {
    await lockedPatient(tx, patientId);
    if (!(await findCurrentAllergy(tx, patientId, allergyId))) {
      throw new NotFoundError('No such allergy entry', { allergyId });
    }
    const userId = actor.userId as string;
    await markAllergyRemoved(tx, allergyId, userId, input.reason);
    const status = statusAfterEntries(await countCurrentAllergies(tx, patientId));
    await setAllergyStatus(tx, patientId, status, userId);
    await recordAuditEvent(tx, {
      actor,
      action: 'patient.allergy_removed',
      entityId: patientId,
      data: { allergyId, status },
    });
    return recordOf(tx, patientId);
  });
}

/** Use case: the patient was asked and has no known allergies; confirmed now by the signed-in user. */
export async function confirmNoKnownAllergies(
  db: Queryable,
  actor: AuditActor,
  patientId: string,
): Promise<AllergyRecord> {
  return withTransaction(db, async (tx) => {
    const before = await lockedPatient(tx, patientId);
    const refusal = noKnownRefusal(before.status);
    if (refusal) throw new AppError('ALLERGY_STATUS', refusal, { status: before.status });
    await setAllergyStatus(tx, patientId, 'no_known', actor.userId);
    await recordAuditEvent(tx, {
      actor,
      action: 'patient.allergy_status_confirmed',
      entityId: patientId,
      data: { status: 'no_known', from: before.status },
    });
    return recordOf(tx, patientId);
  });
}
