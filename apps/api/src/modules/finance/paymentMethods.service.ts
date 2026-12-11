import type {
  CreatePaymentMethodRequest,
  PaymentMethod,
  PaymentMethodListResponse,
  PaymentMethodQuery,
  UpdatePaymentMethodRequest,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { paymentMethodProblem, singleOfKind } from './paymentMethods.policy.js';
import {
  findPaymentMethod,
  findPaymentMethods,
  insertPaymentMethod,
  paymentMethodTaken,
  updatePaymentMethod,
} from './paymentMethods.repository.js';

const taken = (field: 'code' | 'nameEn' | 'kind', value: string) =>
  new AppError(
    'ALREADY_EXISTS',
    field === 'kind' ? `There is already a ${value} payment method` : `A payment method with this ${field} exists`,
    { field },
  );

const invalid = (field: string, message: string) =>
  new ValidationError(message, { issues: [{ path: ['body', field], message, code: 'custom' }] });

/** A concurrent insert or update that ran into a unique index, as the field it guards. */
function takenByConstraint(error: unknown): 'code' | 'nameEn' | 'kind' | null {
  const { code, constraint } = error as { code?: string; constraint?: string };
  if (code !== '23505') return null;
  return (
    ({ payment_method_code_key: 'code', payment_method_name_key: 'nameEn', payment_method_one_cash_or_credit: 'kind' }[
      constraint ?? ''
    ] as 'code' | 'nameEn' | 'kind' | undefined) ?? null
  );
}

/** Use case: payment methods in counter order, filtered. */
export async function listPaymentMethods(db: Queryable, query: PaymentMethodQuery): Promise<PaymentMethodListResponse> {
  return { paymentMethods: await findPaymentMethods(db, query) };
}

/** Use case: a new payment method. Code and English name are unique; there is one cash and one credit method. */
export async function createPaymentMethod(
  db: Queryable,
  actor: AuditActor,
  input: CreatePaymentMethodRequest,
): Promise<PaymentMethod> {
  try {
    return await withTransaction(db, async (tx) => {
      if (await paymentMethodTaken(tx, 'code', input.code)) throw taken('code', input.code);
      if (await paymentMethodTaken(tx, 'nameEn', input.nameEn)) throw taken('nameEn', input.nameEn);
      if (singleOfKind(input.kind) && (await paymentMethodTaken(tx, 'kind', input.kind))) {
        throw taken('kind', input.kind);
      }
      const id = await insertPaymentMethod(tx, input, actor.userId);
      const method = (await findPaymentMethod(tx, id)) as PaymentMethod;
      await recordAuditEvent(tx, { actor, action: 'payment_method.created', entityId: id, data: { method } });
      return method;
    });
  } catch (error) {
    const field = takenByConstraint(error);
    if (field) throw taken(field, field === 'kind' ? input.kind : input[field]);
    throw error;
  }
}

/** Use case: rename, reorder, require a reference or switch a method off. Code and kind never change. */
export async function updatePaymentMethodEntry(
  db: Queryable,
  actor: AuditActor,
  id: string,
  input: UpdatePaymentMethodRequest,
): Promise<PaymentMethod> {
  try {
    return await withTransaction(db, async (tx) => {
      const before = await findPaymentMethod(tx, id);
      if (!before) throw new NotFoundError('No such payment method', { id });
      const problem = paymentMethodProblem({ ...before, ...input });
      if (problem) throw invalid(problem.field, problem.message);
      if (input.nameEn && (await paymentMethodTaken(tx, 'nameEn', input.nameEn, id))) {
        throw taken('nameEn', input.nameEn);
      }
      await updatePaymentMethod(tx, id, { ...input, userId: actor.userId });
      const after = (await findPaymentMethod(tx, id)) as PaymentMethod;
      await recordAuditEvent(tx, { actor, action: 'payment_method.updated', entityId: id, data: { before, after } });
      return after;
    });
  } catch (error) {
    if (takenByConstraint(error) === 'nameEn') throw taken('nameEn', String(input.nameEn));
    throw error;
  }
}
