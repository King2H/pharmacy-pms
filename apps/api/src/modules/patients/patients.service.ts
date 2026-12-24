import {
  birthDateForAge,
  businessDate,
  type CreatePatientRequest,
  type Patient,
  type PatientListResponse,
  type PatientQuery,
  type UpdatePatientRequest,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import { recordAuditEvent, recordRead, type AuditActor } from '../audit/index.js';
import { findBranch } from '../organization/index.js';
import {
  findPatient,
  findPatients,
  insertPatient,
  nextPatientCode,
  patientWithIdDocument,
  updatePatient,
} from './patients.repository.js';

/** Use case: patients found by search, a page at a time (never offered as a whole list). */
/** Use case: find patients; the search is audited, without its text or the patients found (#117). */
export async function listPatients(
  db: Queryable,
  actor: AuditActor,
  query: PatientQuery,
): Promise<PatientListResponse> {
  const found = await findPatients(db, query);
  await recordRead(db, {
    actor,
    action: 'patient.searched',
    data: { search: query.search !== undefined && query.search !== '', status: query.status, page: query.page },
  });
  return found;
}

/** Use case: open a patient's record; who opened it is audited (#117). */
export async function getPatient(db: Queryable, actor: AuditActor, id: string): Promise<Patient> {
  const patient = await findPatient(db, id);
  if (!patient) throw new NotFoundError('No such patient', { id });
  await recordRead(db, { actor, action: 'patient.viewed', entityId: id });
  return patient;
}

/**
 * The date of birth a request gives, or the one its age gives (an estimate), on the signed-in branch's today. A
 * date of birth in the future is refused. Undefined when the request gives neither.
 */
async function birthOf(
  db: Queryable,
  actor: AuditActor,
  input: { birthDate?: string; ageYears?: number },
): Promise<{ birthDate: string; birthDateEstimated: boolean } | undefined> {
  if (input.birthDate === undefined && input.ageYears === undefined) return undefined;
  const branch = actor.branchId ? await findBranch(db, actor.branchId) : undefined;
  const today = businessDate(new Date(), branch?.timeZone);
  if (input.ageYears !== undefined) {
    return { birthDate: birthDateForAge(today, input.ageYears), birthDateEstimated: true };
  }
  const birthDate = input.birthDate as string;
  if (birthDate > today) {
    const message = 'The date of birth is in the future';
    throw new ValidationError(message, { issues: [{ path: ['body', 'birthDate'], message, code: 'custom' }] });
  }
  return { birthDate, birthDateEstimated: false };
}

/** One ID document belongs to one patient (the same person is not registered twice). */
async function refuseIdTaken(
  tx: Queryable,
  input: { idType?: Patient['idType']; idNumber?: string | null },
  exceptId?: string,
): Promise<void> {
  if (!input.idType || !input.idNumber) return;
  const other = await patientWithIdDocument(tx, input.idType, input.idNumber, exceptId);
  if (other) {
    throw new AppError('ALREADY_EXISTS', `Patient ${other.code} already has this ID document`, {
      field: 'idNumber',
      code: other.code,
    });
  }
}

function idTakenByConstraint(error: unknown): boolean {
  const { code, constraint } = error as { code?: string; constraint?: string };
  return code === '23505' && constraint === 'patient_id_document_key';
}

/**
 * The audit trail records which patient and which fields changed, not the values: patient details are health
 * information, and the audit log is read by people who may not see patient records.
 */
const changedFields = (before: Patient, after: Patient) =>
  (Object.keys(after) as (keyof Patient)[]).filter((key) => key !== 'allergyRecord' && before[key] !== after[key]);

/** Use case: register a patient (G20: name, sex and date of birth or age at least), numbered P000001, P000002, … */
export async function createPatient(db: Queryable, actor: AuditActor, input: CreatePatientRequest): Promise<Patient> {
  const birth = (await birthOf(db, actor, input)) as { birthDate: string; birthDateEstimated: boolean };
  try {
    return await withTransaction(db, async (tx) => {
      await refuseIdTaken(tx, input);
      const code = await nextPatientCode(tx);
      const { fullName, sex, phone, idType, idNumber, address, notes } = input;
      const row = { fullName, sex, phone, idType, idNumber, address, notes, ...birth };
      const id = await insertPatient(tx, code, row, actor.userId);
      const patient = (await findPatient(tx, id)) as Patient;
      await recordAuditEvent(tx, { actor, action: 'patient.created', entityId: id, data: { code } });
      return patient;
    });
  } catch (error) {
    if (idTakenByConstraint(error)) await refuseIdTaken(db, input);
    throw error;
  }
}

/** Use case: correct a patient's record or deactivate it; never deleted, prescriptions and sales refer to it. */
export async function updatePatientEntry(
  db: Queryable,
  actor: AuditActor,
  id: string,
  input: UpdatePatientRequest,
): Promise<Patient> {
  const birth = await birthOf(db, actor, input);
  try {
    return await withTransaction(db, async (tx) => {
      const before = await findPatient(tx, id);
      if (!before) throw new NotFoundError('No such patient', { id });
      await refuseIdTaken(tx, input, id);
      const fields: UpdatePatientRequest = { ...input };
      delete fields.ageYears;
      delete fields.birthDate;
      await updatePatient(tx, id, { ...fields, ...birth, userId: actor.userId });
      const after = (await findPatient(tx, id)) as Patient;
      await recordAuditEvent(tx, {
        actor,
        action: 'patient.updated',
        entityId: id,
        data: { code: after.code, changed: changedFields(before, after) },
      });
      return after;
    });
  } catch (error) {
    if (idTakenByConstraint(error)) await refuseIdTaken(db, input, id);
    throw error;
  }
}
