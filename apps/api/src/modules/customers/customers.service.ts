import type {
  CreateCustomerRequest,
  Customer,
  CustomerListResponse,
  CustomerQuery,
  UpdateCustomerRequest,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import {
  customerTaken,
  findCustomer,
  findCustomers,
  insertCustomer,
  nextCustomerCode,
  updateCustomer,
  type CustomerKey,
} from './customers.repository.js';

const LABELS: Record<CustomerKey, string> = { code: 'code', name: 'name', tin: 'TIN' };

const taken = (key: CustomerKey, value: string) =>
  new AppError('ALREADY_EXISTS', `A customer with this ${LABELS[key]} already exists: ${value}`, { field: key });

function takenByConstraint(error: unknown): CustomerKey | null {
  const { code, constraint } = error as { code?: string; constraint?: string };
  if (code !== '23505') return null;
  return (
    ({ customer_name_key: 'name', customer_tin_key: 'tin', customer_code_key: 'code' }[constraint ?? ''] as
      CustomerKey | undefined) ?? null
  );
}

async function refuseTaken(
  tx: Queryable,
  values: Partial<Record<CustomerKey, string | null | undefined>>,
  exceptId?: string,
): Promise<void> {
  for (const key of ['code', 'name', 'tin'] as const) {
    const value = values[key];
    if (value && (await customerTaken(tx, key, value, exceptId))) throw taken(key, value);
  }
}

/** Use case: customers found by search, a page at a time (the counter picks them this way, never from a list). */
export async function listCustomers(db: Queryable, query: CustomerQuery): Promise<CustomerListResponse> {
  return findCustomers(db, query);
}

export async function getCustomer(db: Queryable, id: string): Promise<Customer> {
  const customer = await findCustomer(db, id);
  if (!customer) throw new NotFoundError('No such customer', { id });
  return customer;
}

/** Use case: a new credit customer. Code, name (any letter case) and TIN are unique; codes run C00001, C00002, … */
export async function createCustomer(
  db: Queryable,
  actor: AuditActor,
  input: CreateCustomerRequest,
): Promise<Customer> {
  try {
    return await withTransaction(db, async (tx) => {
      await refuseTaken(tx, input);
      let code = input.code;
      if (code === undefined) {
        do code = await nextCustomerCode(tx);
        while (await customerTaken(tx, 'code', code));
      }
      const id = await insertCustomer(tx, { ...input, code }, actor.userId);
      const customer = (await findCustomer(tx, id)) as Customer;
      await recordAuditEvent(tx, { actor, action: 'customer.created', entityId: id, data: { customer } });
      return customer;
    });
  } catch (error) {
    const key = takenByConstraint(error);
    if (key) throw taken(key, String(key === 'code' ? input.code : input[key]));
    throw error;
  }
}

/** Use case: correct a customer, change its credit limit or deactivate it; never deleted, documents refer to it. */
export async function updateCustomerEntry(
  db: Queryable,
  actor: AuditActor,
  id: string,
  input: UpdateCustomerRequest,
): Promise<Customer> {
  try {
    return await withTransaction(db, async (tx) => {
      const before = await findCustomer(tx, id);
      if (!before) throw new NotFoundError('No such customer', { id });
      await refuseTaken(tx, { name: input.name, tin: input.tin }, id);
      await updateCustomer(tx, id, { ...input, userId: actor.userId });
      const after = (await findCustomer(tx, id)) as Customer;
      await recordAuditEvent(tx, { actor, action: 'customer.updated', entityId: id, data: { before, after } });
      return after;
    });
  } catch (error) {
    const key = takenByConstraint(error);
    if (key === 'name' || key === 'tin') throw taken(key, String(input[key]));
    throw error;
  }
}
