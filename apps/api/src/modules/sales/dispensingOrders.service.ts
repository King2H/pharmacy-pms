import {
  requiredQualifications,
  type CancelDispensingOrderRequest,
  type DispensingOrder,
  type DispensingOrderList,
  type DispensingOrderQuery,
  type PayDispensingOrderRequest,
  type PrepareDispensingOrderRequest,
  type Sale,
  type VerifyDispensingOrderRequest,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError } from '../../lib/errors.js';
import { recordAuditEvent } from '../audit/index.js';
import { nextDocumentNumber } from '../numbering/index.js';
import { findBranch, postingDate } from '../organization/index.js';
import { allergyAudit, allergyCheckOf, checkAllergies, recordAllergyCheck } from '../patients/index.js';
import { checkDispensing, verifyingPermission, type DispensedPrescription } from '../prescriptions/index.js';
import { readSetting } from '../settings/index.js';
import { orderActionAllowed, type DispensingOrderAction } from './dispensingOrder.policy.js';
import {
  dispensingOrderLines,
  findDispensingOrder,
  findDispensingOrders,
  insertDispensingOrder,
  lockDispensingOrder,
  markCancelled,
  markPaid,
  markVerified,
} from './dispensingOrders.repository.js';
import {
  completeSale,
  dispensingLines,
  pricedUnits,
  seesPatients,
  type SaleActor,
  type SaleContext,
} from './sales.service.js';

/**
 * Dispensing orders: the two-step counter (#113, Phase 1 §5.3; ADR-0007 point 1). Where `pos.counter_mode` is
 * `two_step`, someone who may sell prepares an order, a pharmacist verifies it signed in, and a cashier takes payment,
 * which completes the sale (#87) with the order's lines and verification. The prescription rules of the sale (#112)
 * are checked when the order is prepared and verified, and the sale checks them again when it dispenses, as balances
 * and stock may have changed meanwhile. An order reserves nothing. Orders already prepared may still be verified,
 * cancelled and paid after the branch goes back to one step.
 */

const DOCUMENT = 'DO';

/** Who may see the patient of an order: whoever may read patient records. */

async function today(db: Queryable, branchId: string) {
  const branch = await findBranch(db, branchId);
  if (!branch) throw new Error(`The signed-in branch ${branchId} does not exist`);
  return { branch, today: await postingDate(db, branch) };
}

async function readOrder(db: Queryable, actor: SaleActor, branchId: string, id: string): Promise<DispensingOrder> {
  const withPatient = seesPatients(actor.permissions);
  const order = await findDispensingOrder(db, branchId, id, withPatient);
  if (!order) throw new NotFoundError('No such dispensing order', { id });
  // The allergy check is health information: shown to those who see patients.
  return { ...order, allergyCheck: withPatient ? await allergyCheckOf(db, { dispensingOrderId: id }) : null };
}

const MESSAGES: Record<DispensingOrderAction, string> = {
  verify: 'Only an open order that dispenses a prescription is verified',
  cancel: 'Only an order not yet paid or cancelled is cancelled',
  pay: 'Only a verified order is paid',
};

/** The order, locked, if `action` may be done to it now. */
async function lockFor(tx: Queryable, branchId: string, id: string, action: DispensingOrderAction) {
  const order = await lockDispensingOrder(tx, branchId, id);
  if (!order) throw new NotFoundError('No such dispensing order', { id });
  if (!orderActionAllowed(order, action)) {
    throw new AppError('DISPENSING_ORDER_STATUS', MESSAGES[action], { status: order.status, number: order.number });
  }
  return order;
}

/** The order's lines, checked as a sale checks them: sellable at a price, and given from the prescription. */
async function checkLines(
  tx: Queryable,
  branchId: string,
  order: Pick<PrepareDispensingOrderRequest, 'lines' | 'prescriptionId'>,
) {
  const priced = await pricedUnits(tx, order);
  const dated = await today(tx, branchId);
  const prescription =
    order.prescriptionId === null
      ? null
      : await checkDispensing(tx, {
          prescriptionId: order.prescriptionId,
          today: dated.today,
          lines: dispensingLines(order, priced),
        });
  return { ...dated, prescription, units: priced.map(({ unit }) => unit) };
}

/** Use case: prepare an order from what was rung up, at a branch whose counter works in two steps. */
export async function prepareDispensingOrder(
  db: Queryable,
  actor: SaleActor,
  branchId: string,
  input: PrepareDispensingOrderRequest,
): Promise<DispensingOrder> {
  const id = await withTransaction(db, async (tx) => {
    const mode = await readSetting(tx, 'pos.counter_mode', branchId);
    if (mode !== 'two_step') {
      throw new AppError('COUNTER_MODE', 'The seller takes payment at this branch: there are no dispensing orders', {
        mode,
      });
    }
    const { branch, today: businessDate } = await checkLines(tx, branchId, input);
    const { number } = await nextDocumentNumber(tx, { branch, docType: DOCUMENT, businessDate });
    const orderId = await insertDispensingOrder(tx, {
      number,
      branchId,
      prescriptionId: input.prescriptionId,
      note: input.note,
      preparedBy: actor.userId,
      lines: input.lines,
    });
    await recordAuditEvent(tx, {
      actor,
      action: 'dispensing_order.prepared',
      entityId: orderId,
      data: { number, prescriptionId: input.prescriptionId, lines: input.lines.length },
    });
    return orderId;
  });
  return readOrder(db, actor, branchId, id);
}

/**
 * Use case: the signed-in pharmacist verifies an open order (R3). Their qualification must grant the permission its
 * lines need: rx.controlled for a controlled medicine, rx.dispense otherwise. The prescription rules are checked again
 * on the order as it stands.
 */
export async function verifyDispensingOrder(
  db: Queryable,
  actor: SaleActor & { granted: readonly string[] },
  branchId: string,
  id: string,
  input: VerifyDispensingOrderRequest,
): Promise<DispensingOrder> {
  await withTransaction(db, async (tx) => {
    const order = await lockFor(tx, branchId, id, 'verify');
    const lines = await dispensingOrderLines(tx, id);
    const { units, prescription } = await checkLines(tx, branchId, { lines, prescriptionId: order.prescriptionId });
    const permission = verifyingPermission(units.map((unit) => unit.productClass));
    if (!actor.permissions.includes(permission)) {
      throw actor.granted.includes(permission)
        ? new AppError('QUALIFICATION_REQUIRED', 'Your professional qualification does not allow this', {
            permission,
            qualifications: requiredQualifications(permission),
          })
        : new AppError('FORBIDDEN', 'You do not have permission to do this', { permission });
    }
    // Only an order that dispenses a prescription is verified (lockFor), so it has a patient.
    const allergy = await checkAllergies(tx, {
      patientId: (prescription as DispensedPrescription).patientId,
      products: units,
      input: input.allergyCheck,
      disclose: seesPatients(actor.permissions),
    });
    await markVerified(tx, id, actor.userId, input.counsellingNote);
    await recordAllergyCheck(tx, allergy, { branchId, dispensingOrderId: id, checkedBy: actor.userId });
    await recordAuditEvent(tx, {
      actor,
      action: 'dispensing_order.verified',
      entityId: id,
      data: {
        number: order.number,
        permission,
        counselled: input.counsellingNote !== null,
        ...allergyAudit(allergy),
      },
    });
  });
  return readOrder(db, actor, branchId, id);
}

/** Use case: cancel an order not yet paid: it was prepared wrongly, or the patient left. */
export async function cancelDispensingOrder(
  db: Queryable,
  actor: SaleActor,
  branchId: string,
  id: string,
  input: CancelDispensingOrderRequest,
): Promise<DispensingOrder> {
  await withTransaction(db, async (tx) => {
    const order = await lockFor(tx, branchId, id, 'cancel');
    await markCancelled(tx, id, actor.userId, input.reason);
    await recordAuditEvent(tx, {
      actor,
      action: 'dispensing_order.cancelled',
      entityId: id,
      data: { number: order.number, status: order.status, reason: input.reason },
    });
  });
  return readOrder(db, actor, branchId, id);
}

/**
 * Use case: the cashier takes payment for an order, which completes the sale (#87) in their open shift with the
 * order's lines at the prices in force, stock by FEFO and the prescription dispensed (#112), verified by the
 * pharmacist who verified the order. Sent again with the same key, it returns the sale it made.
 */
export async function payDispensingOrder(
  db: Queryable,
  context: SaleContext,
  actor: SaleActor,
  branchId: string,
  id: string,
  input: PayDispensingOrderRequest,
): Promise<{ sale: Sale; replayed: boolean }> {
  const order = await readOrder(db, actor, branchId, id);
  const lines = await dispensingOrderLines(db, id);
  return completeSale(
    db,
    context,
    actor,
    branchId,
    {
      ...input,
      lines: lines.map((line) => ({ ...line })),
      prescriptionId: order.prescription?.id ?? null,
    },
    {
      number: order.number,
      verification: order.verifiedBy ? { verifierId: order.verifiedBy.id, approval: null } : null,
      claim: async (tx) => {
        await lockFor(tx, branchId, id, 'pay');
      },
      settle: (tx, saleId) => markPaid(tx, id, saleId),
    },
  );
}

/** Use case: one order of the branch. */
export function getDispensingOrder(
  db: Queryable,
  actor: SaleActor,
  branchId: string,
  id: string,
): Promise<DispensingOrder> {
  return readOrder(db, actor, branchId, id);
}

/** Use case: the branch's orders, newest first. */
export function listDispensingOrders(
  db: Queryable,
  actor: SaleActor,
  branchId: string,
  query: DispensingOrderQuery,
): Promise<DispensingOrderList> {
  return findDispensingOrders(db, branchId, query, seesPatients(actor.permissions));
}
