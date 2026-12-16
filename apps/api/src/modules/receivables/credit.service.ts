import {
  addDays,
  businessDate,
  Money,
  type Customer,
  type CustomerCredit,
  type CustomerStatement,
  type CustomerStatementQuery,
} from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import { findCustomer } from '../customers/index.js';
import { findBranch } from '../organization/index.js';
import {
  findBalanceBefore,
  findCreditEntries,
  findCustomerBalance,
  findSaleCreditOwed,
  lockCustomerCredit,
} from './credit.repository.js';
import { creditLeft } from './receivables.policy.js';

/**
 * Credit sales (#93, FR-POS-9, ADR-0007 §3): an institution buys on credit up to its limit. What it owes is never
 * stored: it is the sum of its entries in `customer_credit_entry` (credit sales, less their voids, the returns
 * refunded to its account and the payments it made, #128). The limit is checked inside the sale's
 * transaction, under a lock on the customer, so two counters cannot together take it past its limit (ADR-0016).
 */

const fieldError = (path: (string | number)[], message: string) =>
  new ValidationError(message, { issues: [{ path: ['body', ...path], message, code: 'custom' }] });

/** The customer a sale names: it must exist and be active. */
async function activeCustomer(tx: Queryable, customerId: string): Promise<Customer> {
  const customer = await findCustomer(tx, customerId);
  if (!customer) throw fieldError(['customerId'], 'No such customer');
  if (!customer.isActive) throw fieldError(['customerId'], 'This customer is switched off');
  return customer;
}

/**
 * In a sale's transaction: the customer it names, and room for its credit. A credit payment needs an active
 * customer whose limit, less what they owe, covers it (CREDIT_LIMIT_EXCEEDED otherwise). The customer stays locked
 * until the sale commits.
 */
export async function takeCredit(tx: Queryable, customerId: string | null, credit: Money): Promise<Customer | null> {
  if (customerId === null) {
    if (credit.isPositive()) throw fieldError(['customerId'], 'Choose the customer who buys on credit');
    return null;
  }
  const customer = await activeCustomer(tx, customerId);
  if (!credit.isPositive()) return customer;
  await lockCustomerCredit(tx, customer.id);
  const balance = await findCustomerBalance(tx, customer.id);
  if (credit.greaterThan(creditLeft(customer.creditLimit, balance))) {
    throw new AppError('CREDIT_LIMIT_EXCEEDED', `${customer.name} would owe more than their credit limit`, {
      customer: customer.code,
      limit: customer.creditLimit,
      balance: Money.of(balance).toFixed(),
      credit: credit.toFixed(),
    });
  }
  return customer;
}

/**
 * In a return's transaction: a refund to the customer's account comes off what is still owed on that sale, payments
 * allocated to it taken off (#128), never more, so an account never goes into credit by returns.
 */
export async function giveCreditBack(
  tx: Queryable,
  sale: { id: string; customer: { id: string } | null },
  refund: Money,
): Promise<void> {
  if (!sale.customer) throw fieldError(['refund', 'methodId'], 'Only a sale to a customer is refunded to credit');
  await lockCustomerCredit(tx, sale.customer.id);
  const owed = Money.of(await findSaleCreditOwed(tx, sale.id));
  if (refund.greaterThan(owed)) {
    throw fieldError(['refund', 'methodId'], `At most ${owed.toFixed()} of this sale is owed on credit`);
  }
}

async function customerOf(db: Queryable, customerId: string): Promise<Customer> {
  const customer = await findCustomer(db, customerId);
  if (!customer) throw new NotFoundError('No such customer', { id: customerId });
  return customer;
}

/** Use case: what a customer owes now and may still take on credit, as the counter shows it. */
export async function getCustomerCredit(db: Queryable, customerId: string): Promise<CustomerCredit> {
  const customer = await customerOf(db, customerId);
  const balance = await findCustomerBalance(db, customer.id);
  return {
    customerId: customer.id,
    creditLimit: customer.creditLimit,
    balance: Money.of(balance).toFixed(),
    available: creditLeft(customer.creditLimit, balance).toFixed(),
  };
}

/**
 * Use case: a customer's statement for a period of business dates (the last 30 days to today, in the signed-in
 * branch's time zone, by default): what they owed before it, each entry with the balance after it, and what they
 * owed at its end. Every branch's documents count: a customer's account is the pharmacy's.
 */
export async function getCustomerStatement(
  db: Queryable,
  branchId: string,
  customerId: string,
  query: CustomerStatementQuery,
): Promise<CustomerStatement> {
  const customer = await customerOf(db, customerId);
  const branch = await findBranch(db, branchId);
  const to = query.to ?? businessDate(new Date(), branch?.timeZone);
  const from = query.from ?? addDays(to, -30);
  if (from > to) {
    const message = 'The period starts before it ends';
    throw new ValidationError(message, { issues: [{ path: ['query', 'from'], message, code: 'custom' }] });
  }
  const [opening, rows] = await Promise.all([
    findBalanceBefore(db, customer.id, from),
    findCreditEntries(db, customer.id, from, to),
  ]);
  let balance = Money.of(opening);
  const entries = rows.map((row) => {
    balance = balance.plus(Money.of(row.amount));
    return { ...row, amount: Money.of(row.amount).toFixed(), balance: balance.toFixed() };
  });
  return {
    customer: { id: customer.id, code: customer.code, name: customer.name, creditLimit: customer.creditLimit },
    from,
    to,
    opening: Money.of(opening).toFixed(),
    closing: balance.toFixed(),
    entries,
  };
}
