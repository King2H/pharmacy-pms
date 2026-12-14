import type {
  CreateFacilityRequest,
  CreatePrescriberRequest,
  Facility,
  FacilityListResponse,
  FacilityQuery,
  Prescriber,
  PrescriberListResponse,
  PrescriberQuery,
  UpdateFacilityRequest,
  UpdatePrescriberRequest,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import {
  facilityTaken,
  findFacilities,
  findFacility,
  findPrescriber,
  findPrescribers,
  insertFacility,
  insertPrescriber,
  prescriberWithLicence,
  updateFacility,
  updatePrescriber,
} from './prescribers.repository.js';

const uniqueViolation = (error: unknown, constraint: string) => {
  const failure = error as { code?: string; constraint?: string };
  return failure.code === '23505' && failure.constraint === constraint;
};

// Health facilities

const facilityTakenError = (name: string, town: string | null) =>
  new AppError(
    'ALREADY_EXISTS',
    town ? `A facility named ${name} already exists in ${town}` : `A facility named ${name} already exists`,
    { field: 'name' },
  );

/** Use case: facilities found by search, a page at a time. */
export async function listFacilities(db: Queryable, query: FacilityQuery): Promise<FacilityListResponse> {
  return findFacilities(db, query);
}

export async function getFacility(db: Queryable, id: string): Promise<Facility> {
  const facility = await findFacility(db, id);
  if (!facility) throw new NotFoundError('No such facility', { id });
  return facility;
}

/** Use case: add a health facility; its name is unique in its town (letter case aside). */
export async function createFacility(
  db: Queryable,
  actor: AuditActor,
  input: CreateFacilityRequest,
): Promise<Facility> {
  try {
    return await withTransaction(db, async (tx) => {
      if (await facilityTaken(tx, input.name, input.town)) throw facilityTakenError(input.name, input.town);
      const id = await insertFacility(tx, input, actor.userId);
      const facility = (await findFacility(tx, id)) as Facility;
      await recordAuditEvent(tx, { actor, action: 'facility.created', entityId: id, data: { facility } });
      return facility;
    });
  } catch (error) {
    if (uniqueViolation(error, 'health_facility_name_key')) throw facilityTakenError(input.name, input.town);
    throw error;
  }
}

/** Use case: correct a facility or deactivate it; prescribers and prescriptions keep referring to it. */
export async function updateFacilityEntry(
  db: Queryable,
  actor: AuditActor,
  id: string,
  input: UpdateFacilityRequest,
): Promise<Facility> {
  let named = { name: input.name ?? '', town: input.town ?? null };
  try {
    return await withTransaction(db, async (tx) => {
      const before = await findFacility(tx, id);
      if (!before) throw new NotFoundError('No such facility', { id });
      named = { name: input.name ?? before.name, town: input.town === undefined ? before.town : input.town };
      if (await facilityTaken(tx, named.name, named.town, id)) throw facilityTakenError(named.name, named.town);
      await updateFacility(tx, id, { ...input, userId: actor.userId });
      const after = (await findFacility(tx, id)) as Facility;
      await recordAuditEvent(tx, { actor, action: 'facility.updated', entityId: id, data: { before, after } });
      return after;
    });
  } catch (error) {
    if (uniqueViolation(error, 'health_facility_name_key')) throw facilityTakenError(named.name, named.town);
    throw error;
  }
}

// Prescribers

const licenceTaken = (fullName: string) =>
  new AppError('ALREADY_EXISTS', `${fullName} already has this licence number`, {
    field: 'licenceNumber',
    name: fullName,
  });

async function refuseLicenceTaken(tx: Queryable, licenceNumber: string | null | undefined, exceptId?: string) {
  if (!licenceNumber) return;
  const other = await prescriberWithLicence(tx, licenceNumber, exceptId);
  if (other) throw licenceTaken(other.fullName);
}

/** A facility a prescriber is newly linked to must exist and be active; one they already had stays allowed. */
async function refuseFacility(tx: Queryable, facilityId: string | null | undefined, current?: string | null) {
  if (!facilityId || facilityId === current) return;
  const facility = await findFacility(tx, facilityId);
  const message = !facility ? 'No such facility' : !facility.isActive ? 'This facility is inactive' : null;
  if (message) {
    throw new ValidationError(message, { issues: [{ path: ['body', 'facilityId'], message, code: 'custom' }] });
  }
}

/** Use case: prescribers found by search (their name, licence or facility), a page at a time. */
export async function listPrescribers(db: Queryable, query: PrescriberQuery): Promise<PrescriberListResponse> {
  return findPrescribers(db, query);
}

export async function getPrescriber(db: Queryable, id: string): Promise<Prescriber> {
  const prescriber = await findPrescriber(db, id);
  if (!prescriber) throw new NotFoundError('No such prescriber', { id });
  return prescriber;
}

/** Use case: add a prescriber; one licence number belongs to one prescriber. */
export async function createPrescriber(
  db: Queryable,
  actor: AuditActor,
  input: CreatePrescriberRequest,
): Promise<Prescriber> {
  try {
    return await withTransaction(db, async (tx) => {
      await refuseLicenceTaken(tx, input.licenceNumber);
      await refuseFacility(tx, input.facilityId);
      const id = await insertPrescriber(tx, input, actor.userId);
      const prescriber = (await findPrescriber(tx, id)) as Prescriber;
      await recordAuditEvent(tx, { actor, action: 'prescriber.created', entityId: id, data: { prescriber } });
      return prescriber;
    });
  } catch (error) {
    if (uniqueViolation(error, 'prescriber_licence_key')) await refuseLicenceTaken(db, input.licenceNumber);
    throw error;
  }
}

/** Use case: correct a prescriber, move them to another facility or deactivate them. */
export async function updatePrescriberEntry(
  db: Queryable,
  actor: AuditActor,
  id: string,
  input: UpdatePrescriberRequest,
): Promise<Prescriber> {
  try {
    return await withTransaction(db, async (tx) => {
      const before = await findPrescriber(tx, id);
      if (!before) throw new NotFoundError('No such prescriber', { id });
      await refuseLicenceTaken(tx, input.licenceNumber, id);
      await refuseFacility(tx, input.facilityId, before.facility?.id ?? null);
      await updatePrescriber(tx, id, { ...input, userId: actor.userId });
      const after = (await findPrescriber(tx, id)) as Prescriber;
      await recordAuditEvent(tx, { actor, action: 'prescriber.updated', entityId: id, data: { before, after } });
      return after;
    });
  } catch (error) {
    if (uniqueViolation(error, 'prescriber_licence_key')) await refuseLicenceTaken(db, input.licenceNumber, id);
    throw error;
  }
}
