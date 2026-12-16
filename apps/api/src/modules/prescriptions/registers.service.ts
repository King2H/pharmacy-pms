import {
  businessDate,
  MAX_REGISTER_DAYS,
  type ControlledRegister,
  type ControlledRegisterQuery,
  type DispensingHistoryQuery,
  type PrescriptionRegister,
  type PrescriptionRegisterQuery,
} from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import { NotFoundError, ValidationError } from '../../lib/errors.js';
import { recordRead, type AuditActor } from '../audit/index.js';
import { findBranch } from '../organization/index.js';
import {
  findDispensingRecords,
  findRegisterEntries,
  findRegisterProducts,
  isControlledProduct,
  patientExists,
} from './registers.repository.js';

/** Who reads a register: their branch, and whether they may see who the patients are (patients.view). */
export interface RegisterReader {
  branchId: string;
  seesPatients: boolean;
  /** Who reads: a register that names patients, and a patient's history, are audited (#117). */
  actor: AuditActor;
}

const refuse = (field: string, message: string) =>
  new ValidationError(message, { issues: [{ path: ['query', field], message, code: 'custom' }] });

/** The period asked for: this month to date by default, never past today at the branch. */
async function periodOf(
  db: Queryable,
  branchId: string,
  query: { from?: string | undefined; to?: string | undefined },
  now: Date,
): Promise<{ from: string; to: string }> {
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  const today = businessDate(now, branch.timeZone);
  const to = query.to ?? today;
  if (to > today) throw refuse('to', 'A register is read up to today, not into the future');
  const from = query.from ?? (to.slice(0, 8) + '01' <= to ? to.slice(0, 8) + '01' : to);
  if (from > to) throw refuse('from', 'The period starts after it ends');
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 >= MAX_REGISTER_DAYS) {
    throw refuse('from', `At most ${MAX_REGISTER_DAYS} days at a time`);
  }
  return { from, to };
}

/**
 * Use case: the controlled drug register of the branch over a period (R4, FR-RX-5): for each controlled product, what
 * was held at the start, every receipt and issue by batch with the running balance, and what was held at the end.
 * It is the ledger read for controlled medicines, so its closing balance is what the branch holds by construction.
 */
export async function controlledRegister(
  db: Queryable,
  reader: RegisterReader,
  query: ControlledRegisterQuery,
  now = new Date(),
): Promise<ControlledRegister> {
  const period = await periodOf(db, reader.branchId, query, now);
  if (query.productId !== undefined && (await isControlledProduct(db, query.productId)) !== true) {
    throw refuse('productId', 'Only a controlled medicine has a page in the register');
  }
  const filter = { ...period, productId: query.productId };
  const [products, entries] = await Promise.all([
    findRegisterProducts(db, reader.branchId, filter),
    findRegisterEntries(db, reader.branchId, filter, reader.seesPatients),
  ]);
  if (reader.seesPatients) {
    await recordRead(db, {
      actor: reader.actor,
      action: 'prescription.register_viewed',
      entityId: 'controlled',
      data: { ...period, productId: query.productId ?? null },
    });
  }
  return {
    ...period,
    products: products.map((totals) => ({
      ...totals,
      entries: entries
        .filter((entry) => entry.productId === totals.product.id)
        .map(({ productId: _, ...entry }) => entry),
    })),
  };
}

/** Use case: the prescription register of the branch over a period (FR-RPT-7): every dispensing, newest first. */
export async function prescriptionRegister(
  db: Queryable,
  reader: RegisterReader,
  query: PrescriptionRegisterQuery,
  now = new Date(),
): Promise<PrescriptionRegister> {
  const period = await periodOf(db, reader.branchId, query, now);
  const found = await findDispensingRecords(
    db,
    reader.branchId,
    { ...period, productId: query.productId, kind: query.kind, page: query.page, pageSize: query.pageSize },
    reader.seesPatients,
  );
  if (reader.seesPatients) {
    await recordRead(db, {
      actor: reader.actor,
      action: 'prescription.register_viewed',
      entityId: 'prescription',
      data: { ...period, productId: query.productId ?? null, kind: query.kind ?? null, page: query.page },
    });
  }
  return { ...period, ...found };
}

/** Use case: one patient's dispensing history at the branch (FR-RX-5), newest first: what was given, when, by whom. */
export async function dispensingHistory(
  db: Queryable,
  reader: RegisterReader,
  patientId: string,
  query: DispensingHistoryQuery,
): Promise<PrescriptionRegister> {
  if (!(await patientExists(db, patientId))) throw new NotFoundError('No such patient', { id: patientId });
  const found = await findDispensingRecords(
    db,
    reader.branchId,
    { from: null, to: null, patientId, page: query.page, pageSize: query.pageSize },
    reader.seesPatients,
  );
  await recordRead(db, {
    actor: reader.actor,
    action: 'patient.history_viewed',
    entityId: patientId,
    data: { page: query.page },
  });
  return { from: null, to: null, ...found };
}
