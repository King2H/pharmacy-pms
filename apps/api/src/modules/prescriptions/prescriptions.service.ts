import { createHash } from 'node:crypto';
import {
  addDays,
  businessDate,
  isAttachmentMediaType,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_RECORD,
  type Attachment,
  type AttachmentMediaType,
  type CancelPrescriptionRequest,
  type Prescription,
  type PrescriptionListResponse,
  type PrescriptionQuery,
  type PrescriptionRequest,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import { recordAuditEvent, recordRead, type AuditActor } from '../audit/index.js';
import { nextDocumentNumber } from '../numbering/index.js';
import { findBranch } from '../organization/index.js';
import { findPatient } from '../patients/index.js';
import { findFacility, findPrescriber } from '../prescribers/index.js';
import { readSetting } from '../settings/index.js';
import {
  attachmentWithHash,
  cancelPrescription,
  countAttachments,
  dispensingStarted,
  findAttachmentContent,
  findItems,
  findPrescription,
  findPrescriptions,
  insertAttachment,
  insertPrescription,
  lockPrescription,
  medicineFacts,
  prescriptionWithSerial,
  replaceItems,
  updatePrescription,
  type PrescriptionItemRow,
} from './prescriptions.repository.js';

type Issue = { path: (string | number)[]; message: string };

const invalid = (issues: Issue[]) =>
  new ValidationError(issues[0]?.message ?? 'The prescription is not valid', {
    issues: issues.map((issue) => ({ path: ['body', ...issue.path], message: issue.message, code: 'custom' })),
  });

const uniqueViolation = (error: unknown, constraint: string) => {
  const failure = error as { code?: string; constraint?: string };
  return failure.code === '23505' && failure.constraint === constraint;
};

async function branchOf(db: Queryable, branchId: string | null) {
  if (!branchId) throw new Error('A prescription is entered at the signed-in branch');
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  return branch;
}

/** Today at the signed-in branch: what decides whether a prescription has expired. */
async function todayAt(db: Queryable, branchId: string | null): Promise<string> {
  return businessDate(new Date(), (await branchOf(db, branchId)).timeZone);
}

/** Use case: the prescription register, found by number, serial number, patient or prescriber. */
export async function listPrescriptions(
  db: Queryable,
  actor: AuditActor,
  query: PrescriptionQuery,
): Promise<PrescriptionListResponse> {
  const found = await findPrescriptions(db, query, await todayAt(db, actor.branchId));
  // One patient's prescriptions are a read of that patient; any other list is a search (#117).
  const filters = {
    search: query.search !== undefined && query.search !== '',
    state: query.state,
    kind: query.kind ?? null,
    page: query.page,
  };
  await recordRead(
    db,
    query.patientId
      ? { actor, action: 'patient.prescriptions_viewed', entityId: query.patientId, data: filters }
      : { actor, action: 'prescription.searched', data: filters },
  );
  return found;
}

export async function getPrescription(db: Queryable, actor: AuditActor, id: string): Promise<Prescription> {
  const prescription = await findPrescription(db, id, await todayAt(db, actor.branchId));
  if (!prescription) throw new NotFoundError('No such prescription', { id });
  await recordRead(db, { actor, action: 'prescription.viewed', entityId: id });
  return prescription;
}

interface Before {
  patientId: string;
  prescriberId: string;
  facilityId: string | null;
  genericIds: Set<string>;
  productIds: Set<string>;
  routeIds: Set<string>;
}

/**
 * What an entry (or a correction) must satisfy beyond its schema, on `today`: written on or before today and
 * still valid; an active patient, prescriber, facility, generic, product and route for each newly chosen (one
 * kept from before may since have been deactivated); no controlled medicine on an ordinary prescription; and a
 * special form's serial number used once. Returns the last valid day.
 */
async function checkEntry(
  tx: Queryable,
  input: PrescriptionRequest,
  today: string,
  before?: Before & { id: string },
): Promise<string> {
  const issues: Issue[] = [];
  if (input.issueDate > today) issues.push({ path: ['issueDate'], message: 'The issue date is in the future' });
  const days = await readSetting(
    tx,
    input.kind === 'controlled' ? 'rx.controlled_validity_days' : 'rx.validity_days',
    null,
  );
  const validUntil = addDays(input.issueDate, days);
  if (validUntil < today) {
    issues.push({ path: ['issueDate'], message: `This prescription expired on ${validUntil}` });
  }

  const unusable = (found: { isActive: boolean } | undefined, kept: boolean, what: string) =>
    !found ? `No such ${what}` : !found.isActive && !kept ? `This ${what} is inactive` : null;
  const [patient, prescriber, facility] = await Promise.all([
    findPatient(tx, input.patientId),
    findPrescriber(tx, input.prescriberId),
    input.facilityId ? findFacility(tx, input.facilityId) : Promise.resolve(undefined),
  ]);
  const patientProblem = unusable(patient, before?.patientId === input.patientId, 'patient');
  if (patientProblem) issues.push({ path: ['patientId'], message: patientProblem });
  const prescriberProblem = unusable(prescriber, before?.prescriberId === input.prescriberId, 'prescriber');
  if (prescriberProblem) issues.push({ path: ['prescriberId'], message: prescriberProblem });
  if (input.facilityId) {
    const facilityProblem = unusable(facility, before?.facilityId === input.facilityId, 'facility');
    if (facilityProblem) issues.push({ path: ['facilityId'], message: facilityProblem });
  }

  const ids = (pick: (item: PrescriptionRequest['items'][number]) => string | null) => [
    ...new Set(input.items.map(pick).filter((id): id is string => id !== null)),
  ];
  const facts = await medicineFacts(tx, {
    genericIds: ids((item) => item.genericId),
    productIds: ids((item) => item.productId),
    routeIds: ids((item) => item.routeId),
  });
  input.items.forEach((item, index) => {
    if (item.genericId) {
      const generic = facts.generics.find((row) => row.id === item.genericId);
      const problem = unusable(generic, before?.genericIds.has(item.genericId) ?? false, 'generic');
      if (problem) issues.push({ path: ['items', index, 'genericId'], message: problem });
    }
    if (item.productId) {
      const product = facts.products.find((row) => row.id === item.productId);
      const problem = unusable(product, before?.productIds.has(item.productId) ?? false, 'product');
      if (problem) issues.push({ path: ['items', index, 'productId'], message: problem });
      else if (product?.productClass === 'controlled' && input.kind !== 'controlled') {
        issues.push({
          path: ['items', index, 'productId'],
          message: 'A controlled medicine is prescribed only on a controlled prescription',
        });
      }
    }
    if (item.routeId) {
      const route = facts.routes.find((row) => row.id === item.routeId);
      const problem = unusable(route, before?.routeIds.has(item.routeId) ?? false, 'route');
      if (problem) issues.push({ path: ['items', index, 'routeId'], message: problem });
    }
  });
  if (issues.length > 0) throw invalid(issues);

  if (input.serialNumber) {
    const other = await prescriptionWithSerial(tx, input.serialNumber, before?.id);
    if (other) throw serialTaken(other.number);
  }
  return validUntil;
}

const serialTaken = (number: string) =>
  new AppError('ALREADY_EXISTS', `Prescription ${number} has this serial number`, {
    field: 'serialNumber',
    number,
  });

async function refuseSerialTaken(db: Queryable, serialNumber: string | null, exceptId?: string): Promise<void> {
  const other = serialNumber ? await prescriptionWithSerial(db, serialNumber, exceptId) : undefined;
  if (other) throw serialTaken(other.number);
}

const itemRows = (input: PrescriptionRequest): PrescriptionItemRow[] => input.items.map((item) => ({ ...item }));

const headerRow = (input: PrescriptionRequest, validUntil: string) => ({
  patientId: input.patientId,
  prescriberId: input.prescriberId,
  facilityId: input.facilityId,
  issueDate: input.issueDate,
  kind: input.kind,
  serialNumber: input.serialNumber,
  validUntil,
  notes: input.notes,
});

/** Use case: enter a prescription as received, numbered at the signed-in branch. */
export async function createPrescription(
  db: Queryable,
  actor: AuditActor,
  input: PrescriptionRequest,
): Promise<Prescription> {
  try {
    return await withTransaction(db, async (tx) => {
      const branch = await branchOf(tx, actor.branchId);
      const today = businessDate(new Date(), branch.timeZone);
      const validUntil = await checkEntry(tx, input, today);
      const { number } = await nextDocumentNumber(tx, { branch, docType: 'RX', businessDate: today });
      const id = await insertPrescription(tx, {
        ...headerRow(input, validUntil),
        branchId: branch.id,
        number,
        userId: actor.userId,
      });
      await replaceItems(tx, id, itemRows(input));
      await recordAuditEvent(tx, {
        actor,
        action: 'prescription.created',
        entityId: id,
        data: { number, kind: input.kind, items: input.items.length },
      });
      return (await findPrescription(tx, id, today)) as Prescription;
    });
  } catch (error) {
    if (uniqueViolation(error, 'prescription_serial_key')) await refuseSerialTaken(db, input.serialNumber);
    throw error;
  }
}

const statusError = (number: string, reason: 'cancelled' | 'dispensed' | 'dispensing_started') =>
  new AppError(
    'PRESCRIPTION_STATUS',
    {
      cancelled: `Prescription ${number} was cancelled`,
      dispensed: `Everything on prescription ${number} was dispensed`,
      dispensing_started: `Something was dispensed on prescription ${number}, so it is kept as it is`,
    }[reason],
    { reason, number },
  );

/** Use case: correct a prescription entered wrongly, as long as nothing was dispensed on it. */
export async function updatePrescriptionEntry(
  db: Queryable,
  actor: AuditActor,
  id: string,
  input: PrescriptionRequest,
): Promise<Prescription> {
  try {
    return await withTransaction(db, async (tx) => {
      const stored = await lockPrescription(tx, id);
      if (!stored) throw new NotFoundError('No such prescription', { id });
      if (stored.cancelledAt) throw statusError(stored.number, 'cancelled');
      if (await dispensingStarted(tx, id)) throw statusError(stored.number, 'dispensing_started');
      const today = await todayAt(tx, actor.branchId);
      const before = (await findPrescription(tx, id, today)) as Prescription;
      const validUntil = await checkEntry(tx, input, today, {
        id,
        patientId: before.patient.id,
        prescriberId: before.prescriber.id,
        facilityId: before.facility?.id ?? null,
        genericIds: new Set(before.items.flatMap((item) => (item.generic ? [item.generic.id] : []))),
        productIds: new Set(before.items.flatMap((item) => (item.product ? [item.product.id] : []))),
        routeIds: new Set(before.items.flatMap((item) => (item.route ? [item.route.id] : []))),
      });
      await updatePrescription(tx, id, { ...headerRow(input, validUntil), userId: actor.userId });
      await replaceItems(tx, id, itemRows(input));
      const after = (await findPrescription(tx, id, today)) as Prescription;
      await recordAuditEvent(tx, {
        actor,
        action: 'prescription.updated',
        entityId: id,
        data: { number: stored.number, changed: changedParts(before, after) },
      });
      return after;
    });
  } catch (error) {
    if (uniqueViolation(error, 'prescription_serial_key')) await refuseSerialTaken(db, input.serialNumber, id);
    throw error;
  }
}

/** Which parts of a prescription a correction changed: the audit names them, not the clinical details. */
function changedParts(before: Prescription, after: Prescription): string[] {
  const parts: [string, (rx: Prescription) => unknown][] = [
    ['patient', (rx) => rx.patient.id],
    ['prescriber', (rx) => rx.prescriber.id],
    ['facility', (rx) => rx.facility?.id ?? null],
    ['issueDate', (rx) => rx.issueDate],
    ['kind', (rx) => rx.kind],
    ['serialNumber', (rx) => rx.serialNumber],
    ['notes', (rx) => rx.notes],
    // An item's id changes with every correction; what was prescribed is the rest.
    ['items', (rx) => rx.items.map((item) => ({ ...item, id: undefined }))],
  ];
  return parts.filter(([, read]) => JSON.stringify(read(before)) !== JSON.stringify(read(after))).map(([name]) => name);
}

/** Use case: cancel a prescription, or what is left of it once part was dispensed; the reason is kept. */
export async function cancelPrescriptionEntry(
  db: Queryable,
  actor: AuditActor,
  id: string,
  input: CancelPrescriptionRequest,
): Promise<Prescription> {
  return withTransaction(db, async (tx) => {
    const stored = await lockPrescription(tx, id);
    if (!stored) throw new NotFoundError('No such prescription', { id });
    if (stored.cancelledAt) throw statusError(stored.number, 'cancelled');
    const items = await findItems(tx, id);
    if (items.every((item) => item.balance === 0)) throw statusError(stored.number, 'dispensed');
    await cancelPrescription(tx, id, { reason: input.reason, userId: actor.userId });
    await recordAuditEvent(tx, {
      actor,
      action: 'prescription.cancelled',
      entityId: id,
      data: { number: stored.number, reason: input.reason },
    });
    return (await findPrescription(tx, id, await todayAt(tx, actor.branchId))) as Prescription;
  });
}

/** The first bytes each kind of file starts with: a file must be what it says it is. */
function looksLike(mediaType: AttachmentMediaType, content: Buffer): boolean {
  const starts = (...bytes: number[]) => bytes.every((byte, index) => content[index] === byte);
  switch (mediaType) {
    case 'image/jpeg':
      return starts(0xff, 0xd8, 0xff);
    case 'image/png':
      return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case 'image/webp':
      return (
        content.subarray(0, 4).toString('latin1') === 'RIFF' && content.subarray(8, 12).toString('latin1') === 'WEBP'
      );
    case 'application/pdf':
      return content.subarray(0, 5).toString('latin1') === '%PDF-';
  }
}

const fileIssue = (message: string) =>
  new ValidationError(message, { issues: [{ path: ['body'], message, code: 'custom' }] });

/**
 * Use case: attach a photo or scan of the paper prescription. The same file twice is kept once (the second
 * upload answers with the first).
 */
export async function addAttachment(
  db: Queryable,
  actor: AuditActor,
  id: string,
  input: { fileName: string; mediaType: string | undefined; content: unknown },
): Promise<{ attachment: Attachment; created: boolean }> {
  const mediaType = input.mediaType?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!isAttachmentMediaType(mediaType)) throw fileIssue('Attach a JPEG, PNG or WebP photo, or a PDF scan');
  const content = input.content;
  if (!Buffer.isBuffer(content) || content.length === 0) throw fileIssue('The file is empty');
  if (content.length > MAX_ATTACHMENT_BYTES) {
    throw new AppError('PAYLOAD_TOO_LARGE', 'The file is larger than 5 MB');
  }
  if (!looksLike(mediaType, content)) throw fileIssue(`The file is not a ${mediaType} file`);
  const sha256 = createHash('sha256').update(content).digest('hex');

  return withTransaction(db, async (tx) => {
    const stored = await lockPrescription(tx, id);
    if (!stored) throw new NotFoundError('No such prescription', { id });
    if (stored.cancelledAt) throw statusError(stored.number, 'cancelled');
    const earlier = await attachmentWithHash(tx, id, sha256);
    if (earlier) return { attachment: earlier, created: false };
    if ((await countAttachments(tx, id)) >= MAX_ATTACHMENTS_PER_RECORD) {
      throw new AppError('ATTACHMENT_LIMIT', `A prescription has at most ${MAX_ATTACHMENTS_PER_RECORD} attachments`, {
        limit: MAX_ATTACHMENTS_PER_RECORD,
      });
    }
    const attachmentId = await insertAttachment(tx, {
      prescriptionId: id,
      fileName: input.fileName,
      mediaType,
      sha256,
      content,
      userId: actor.userId,
    });
    await recordAuditEvent(tx, {
      actor,
      action: 'prescription.attachment_added',
      entityId: id,
      data: { number: stored.number, attachmentId, mediaType, byteSize: content.length, sha256 },
    });
    const attachment = (await attachmentWithHash(tx, id, sha256)) as Attachment;
    return { attachment, created: true };
  });
}

/** Use case: one attachment's file, to show or download. */
export async function getAttachmentContent(db: Queryable, actor: AuditActor, id: string, attachmentId: string) {
  const file = await findAttachmentContent(db, id, attachmentId);
  if (!file) throw new NotFoundError('No such attachment', { id, attachmentId });
  await recordRead(db, { actor, action: 'prescription.attachment_viewed', entityId: id, data: { attachmentId } });
  return file;
}
