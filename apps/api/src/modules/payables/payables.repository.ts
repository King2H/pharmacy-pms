import { randomUUID } from 'node:crypto';
import type {
  PayableDocumentStatus,
  SupplierPaymentMethod,
  SupplierCreditNote,
  SupplierCreditNoteQuery,
  SupplierInvoiceQuery,
  SupplierPaymentQuery,
  SupplierReturn,
} from '@pms/shared';

type SupplierReturnCreditNote = SupplierReturn['creditNotes'][number];
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

type SupplierRef = { id: string; code: string; name: string };

// Invoices

export async function insertInvoice(
  db: Queryable,
  invoice: {
    branchId: string;
    supplierId: string;
    goodsReceiptId: string;
    invoiceNo: string;
    invoiceDate: string;
    dueDate: string;
    subtotal: string;
    taxAmount: string;
    amount: string;
    userId: string | null;
  },
): Promise<string> {
  const row = await db
    .insertInto('supplier_invoice')
    .values({
      branch_id: invoice.branchId,
      supplier_id: invoice.supplierId,
      goods_receipt_id: invoice.goodsReceiptId,
      invoice_no: invoice.invoiceNo,
      invoice_date: invoice.invoiceDate,
      due_date: invoice.dueDate,
      subtotal: invoice.subtotal,
      tax_amount: invoice.taxAmount,
      amount: invoice.amount,
      created_by: invoice.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export interface InvoiceRow {
  id: string;
  supplier: SupplierRef;
  goodsReceipt: { id: string; number: string };
  invoiceNo: string;
  invoiceDate: string;
  dueDate: string;
  subtotal: string;
  taxAmount: string;
  amount: string;
  paid: string;
  credited: string;
  createdAt: string;
}

const paidSql = sql<string>`(SELECT coalesce(sum(a.amount), 0)::numeric(16, 2)::text
  FROM supplier_payment_allocation a JOIN supplier_payment p ON p.id = a.supplier_payment_id
  WHERE a.supplier_invoice_id = i.id AND p.status = 'posted')`;
const creditedSql = sql<string>`(SELECT coalesce(sum(c.amount), 0)::numeric(16, 2)::text
  FROM supplier_credit_note c WHERE c.supplier_invoice_id = i.id AND c.status = 'posted')`;
/** The open balance, for filters and ordering; the service works it out again with `Money`. */
const openSql = sql`(i.amount - ${paidSql}::numeric - ${creditedSql}::numeric)`;

function invoiceQuery(db: Queryable, branchId: string) {
  return db
    .selectFrom('supplier_invoice as i')
    .innerJoin('supplier as s', 's.id', 'i.supplier_id')
    .innerJoin('goods_receipt as r', 'r.id', 'i.goods_receipt_id')
    .where('i.branch_id', '=', branchId)
    .select([
      'i.id',
      sql<SupplierRef>`jsonb_build_object('id', s.id, 'code', s.code, 'name', s.name)`.as('supplier'),
      sql<InvoiceRow['goodsReceipt']>`jsonb_build_object('id', r.id, 'number', r.number)`.as('goodsReceipt'),
      'i.invoice_no as invoiceNo',
      'i.invoice_date as invoiceDate',
      'i.due_date as dueDate',
      'i.subtotal',
      'i.tax_amount as taxAmount',
      'i.amount',
      paidSql.as('paid'),
      creditedSql.as('credited'),
      sql<string>`to_json(i.created_at)#>>'{}'`.as('createdAt'),
    ]);
}

export async function findInvoice(db: Queryable, branchId: string, id: string): Promise<InvoiceRow | undefined> {
  return invoiceQuery(db, branchId).where('i.id', '=', id).executeTakeFirst();
}

export async function findInvoices(
  db: Queryable,
  branchId: string,
  query: SupplierInvoiceQuery,
): Promise<{ invoices: InvoiceRow[]; total: number }> {
  let base = invoiceQuery(db, branchId);
  if (query.supplierId) base = base.where('i.supplier_id', '=', query.supplierId);
  if (query.status === 'unpaid') base = base.where(sql<boolean>`${openSql} > 0`);
  if (query.status === 'paid') base = base.where(sql<boolean>`${openSql} <= 0`);
  const [invoices, count] = await Promise.all([
    base
      .orderBy('i.due_date')
      .orderBy('i.invoice_date')
      .orderBy('i.id')
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .execute(),
    base
      .clearSelect()
      .select(sql<string>`count(*)`.as('total'))
      .executeTakeFirstOrThrow(),
  ]);
  return { invoices, total: Number(count.total) };
}

/** Every invoice of the branch with something left to pay, for ageing. */
export async function findUnpaidInvoices(db: Queryable, branchId: string): Promise<InvoiceRow[]> {
  return invoiceQuery(db, branchId)
    .where(sql<boolean>`${openSql} > 0`)
    .orderBy('i.due_date')
    .execute();
}

/** The invoices of these goods receipts, locked like `lockInvoices`; receipts with nothing to pay have none. */
export async function lockReceiptInvoices(
  db: Queryable,
  branchId: string,
  goodsReceiptIds: readonly string[],
): Promise<InvoiceRow[]> {
  if (goodsReceiptIds.length === 0) return [];
  const ids = await db
    .selectFrom('supplier_invoice')
    .select('id')
    .where('branch_id', '=', branchId)
    .where('goods_receipt_id', 'in', [...goodsReceiptIds])
    .execute();
  return lockInvoices(
    db,
    branchId,
    ids.map((row) => row.id),
  );
}

/** Locks the invoices (in id order, so two payments never wait on each other) and reads their balances. */
export async function lockInvoices(db: Queryable, branchId: string, ids: readonly string[]): Promise<InvoiceRow[]> {
  if (ids.length === 0) return [];
  await db
    .selectFrom('supplier_invoice')
    .select('id')
    .where('branch_id', '=', branchId)
    .where('id', 'in', [...ids])
    .orderBy('id')
    .forUpdate()
    .execute();
  return invoiceQuery(db, branchId)
    .where('i.id', 'in', [...ids])
    .execute();
}

// Payments

export interface PaymentRow {
  id: string;
  number: string;
  status: PayableDocumentStatus;
  supplier: SupplierRef;
  paymentDate: string;
  method: SupplierPaymentMethod;
  reference: string | null;
  amount: string;
  withholdingAmount: string;
  withholdingRate: string | null;
  notes: string | null;
  invoices: number;
  createdAt: string;
  createdBy: string | null;
  voidReason: string | null;
  voidedAt: string | null;
}

export async function insertPayment(
  db: Queryable,
  payment: {
    number: string;
    branchId: string;
    supplierId: string;
    paymentDate: string;
    method: SupplierPaymentMethod;
    reference: string | null;
    notes: string | null;
    amount: string;
    withholdingAmount: string;
    withholdingRate: string | null;
    userId: string | null;
    idempotencyKey: string;
    requestHash: string;
    allocations: readonly { invoiceId: string; amount: string; withholdingAmount: string }[];
  },
): Promise<string> {
  const row = await db
    .insertInto('supplier_payment')
    .values({
      number: payment.number,
      branch_id: payment.branchId,
      supplier_id: payment.supplierId,
      payment_date: payment.paymentDate,
      method: payment.method,
      reference: payment.reference,
      notes: payment.notes,
      amount: payment.amount,
      withholding_amount: payment.withholdingAmount,
      withholding_rate: payment.withholdingRate,
      created_by: payment.userId,
      idempotency_key: payment.idempotencyKey,
      request_hash: payment.requestHash,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('supplier_payment_allocation')
    .values(
      payment.allocations.map((allocation) => ({
        supplier_payment_id: row.id,
        supplier_invoice_id: allocation.invoiceId,
        amount: allocation.amount,
        withholding_amount: allocation.withholdingAmount,
      })),
    )
    .execute();
  return row.id;
}

function paymentQuery(db: Queryable, branchId: string) {
  return db
    .selectFrom('supplier_payment as p')
    .innerJoin('supplier as s', 's.id', 'p.supplier_id')
    .leftJoin('app_user as creator', 'creator.id', 'p.created_by')
    .where('p.branch_id', '=', branchId)
    .select([
      'p.id',
      'p.number',
      sql<PayableDocumentStatus>`p.status`.as('status'),
      sql<SupplierRef>`jsonb_build_object('id', s.id, 'code', s.code, 'name', s.name)`.as('supplier'),
      'p.payment_date as paymentDate',
      sql<SupplierPaymentMethod>`p.method`.as('method'),
      'p.reference',
      'p.amount',
      'p.withholding_amount as withholdingAmount',
      sql<string | null>`p.withholding_rate::text`.as('withholdingRate'),
      'p.notes',
      sql<number>`(SELECT count(*)::int FROM supplier_payment_allocation a WHERE a.supplier_payment_id = p.id)`.as(
        'invoices',
      ),
      sql<string>`to_json(p.created_at)#>>'{}'`.as('createdAt'),
      'creator.full_name as createdBy',
      'p.void_reason as voidReason',
      sql<string | null>`to_json(p.voided_at)#>>'{}'`.as('voidedAt'),
    ]);
}

export async function findPayment(
  db: Queryable,
  branchId: string,
  id: string,
  lock = false,
): Promise<PaymentRow | undefined> {
  let query = paymentQuery(db, branchId).where('p.id', '=', id);
  if (lock) query = query.modifyEnd(sql`FOR UPDATE OF p`);
  return query.executeTakeFirst();
}

export async function findPayments(
  db: Queryable,
  branchId: string,
  query: SupplierPaymentQuery,
): Promise<{ payments: PaymentRow[]; total: number }> {
  let base = paymentQuery(db, branchId);
  if (query.supplierId) base = base.where('p.supplier_id', '=', query.supplierId);
  if (query.status !== 'all') base = base.where('p.status', '=', query.status);
  const [payments, count] = await Promise.all([
    base
      .orderBy('p.payment_date', 'desc')
      .orderBy('p.number', 'desc')
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .execute(),
    base
      .clearSelect()
      .select(sql<string>`count(*)`.as('total'))
      .executeTakeFirstOrThrow(),
  ]);
  return { payments, total: Number(count.total) };
}

export async function findPaymentAllocations(db: Queryable, paymentId: string) {
  return db
    .selectFrom('supplier_payment_allocation as a')
    .innerJoin('supplier_invoice as i', 'i.id', 'a.supplier_invoice_id')
    .select([
      'a.supplier_invoice_id as invoiceId',
      'i.invoice_no as invoiceNo',
      'i.invoice_date as invoiceDate',
      'i.due_date as dueDate',
      'a.amount',
      'a.withholding_amount as withholdingAmount',
    ])
    .where('a.supplier_payment_id', '=', paymentId)
    .orderBy('i.due_date')
    .orderBy('i.id')
    .execute();
}

/** The payments that settled an invoice, voided ones included. */
export async function findInvoicePayments(db: Queryable, invoiceId: string) {
  return db
    .selectFrom('supplier_payment_allocation as a')
    .innerJoin('supplier_payment as p', 'p.id', 'a.supplier_payment_id')
    .select([
      'p.id',
      'p.number',
      sql<PayableDocumentStatus>`p.status`.as('status'),
      'p.payment_date as paymentDate',
      sql<SupplierPaymentMethod>`p.method`.as('method'),
      'a.amount',
      'a.withholding_amount as withholdingAmount',
    ])
    .where('a.supplier_invoice_id', '=', invoiceId)
    .orderBy('p.payment_date')
    .orderBy('p.number')
    .execute();
}

// Credit notes

export async function insertCreditNote(
  db: Queryable,
  note: {
    number: string;
    branchId: string;
    supplierId: string;
    invoiceId: string;
    supplierReference: string | null;
    noteDate: string;
    amount: string;
    taxAmount: string;
    reason: string;
    supplierReturnId?: string | null;
    userId: string | null;
    /** The request's key (#186); a note a supplier return makes has none, and gets a key no request has. */
    request?: { idempotencyKey: string; requestHash: string };
  },
): Promise<string> {
  const row = await db
    .insertInto('supplier_credit_note')
    .values({
      number: note.number,
      branch_id: note.branchId,
      supplier_id: note.supplierId,
      supplier_invoice_id: note.invoiceId,
      supplier_reference: note.supplierReference,
      note_date: note.noteDate,
      amount: note.amount,
      tax_amount: note.taxAmount,
      reason: note.reason,
      supplier_return_id: note.supplierReturnId ?? null,
      created_by: note.userId,
      idempotency_key: note.request?.idempotencyKey ?? randomUUID(),
      request_hash: note.request?.requestHash ?? '0'.repeat(64),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

function creditNoteQuery(db: Queryable, branchId: string) {
  return db
    .selectFrom('supplier_credit_note as c')
    .innerJoin('supplier as s', 's.id', 'c.supplier_id')
    .innerJoin('supplier_invoice as i', 'i.id', 'c.supplier_invoice_id')
    .where('c.branch_id', '=', branchId)
    .select([
      'c.id',
      'c.number',
      sql<PayableDocumentStatus>`c.status`.as('status'),
      sql<SupplierRef>`jsonb_build_object('id', s.id, 'code', s.code, 'name', s.name)`.as('supplier'),
      sql<SupplierCreditNote['invoice']>`jsonb_build_object('id', i.id, 'invoiceNo', i.invoice_no)`.as('invoice'),
      'c.supplier_reference as supplierReference',
      'c.note_date as noteDate',
      'c.amount',
      'c.tax_amount as taxAmount',
      'c.reason',
      'c.void_reason as voidReason',
      sql<string | null>`to_json(c.voided_at)#>>'{}'`.as('voidedAt'),
      sql<string>`to_json(c.created_at)#>>'{}'`.as('createdAt'),
    ]);
}

export async function findCreditNote(
  db: Queryable,
  branchId: string,
  id: string,
  lock = false,
): Promise<SupplierCreditNote | undefined> {
  let query = creditNoteQuery(db, branchId).where('c.id', '=', id);
  if (lock) query = query.modifyEnd(sql`FOR UPDATE OF c`);
  return query.executeTakeFirst();
}

export async function findCreditNotes(
  db: Queryable,
  branchId: string,
  query: SupplierCreditNoteQuery & { invoiceId?: string },
): Promise<{ creditNotes: SupplierCreditNote[]; total: number }> {
  let base = creditNoteQuery(db, branchId);
  if (query.supplierId) base = base.where('c.supplier_id', '=', query.supplierId);
  if (query.invoiceId) base = base.where('c.supplier_invoice_id', '=', query.invoiceId);
  const [creditNotes, count] = await Promise.all([
    base
      .orderBy('c.note_date', 'desc')
      .orderBy('c.number', 'desc')
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .execute(),
    base
      .clearSelect()
      .select(sql<string>`count(*)`.as('total'))
      .executeTakeFirstOrThrow(),
  ]);
  return { creditNotes, total: Number(count.total) };
}

/** Voids a payment or a credit note; the trigger allows nothing else. */
export async function markVoided(
  db: Queryable,
  table: 'supplier_payment' | 'supplier_credit_note',
  id: string,
  voided: { reason: string; userId: string | null },
): Promise<void> {
  await db
    .updateTable(table)
    .set({ status: 'voided', void_reason: voided.reason, voided_by: voided.userId, voided_at: sql`now()` })
    .where('id', '=', id)
    .execute();
}

/** The credit notes raised by these returns to the supplier (#68), by return, oldest first. */
export async function findReturnCreditNotes(
  db: Queryable,
  supplierReturnIds: readonly string[],
): Promise<Map<string, SupplierReturnCreditNote[]>> {
  if (supplierReturnIds.length === 0) return new Map();
  const rows = await db
    .selectFrom('supplier_credit_note as c')
    .innerJoin('supplier_invoice as i', 'i.id', 'c.supplier_invoice_id')
    .select([
      'c.supplier_return_id as supplierReturnId',
      'c.id',
      'c.number',
      'i.invoice_no as invoiceNo',
      sql<string>`c.amount::text`.as('amount'),
      sql<string>`c.tax_amount::text`.as('taxAmount'),
      sql<PayableDocumentStatus>`c.status`.as('status'),
    ])
    .where('c.supplier_return_id', 'in', [...supplierReturnIds])
    .orderBy('c.created_at')
    .orderBy('c.id')
    .execute();
  const byReturn = new Map<string, SupplierReturnCreditNote[]>();
  for (const { supplierReturnId, ...note } of rows) {
    const id = supplierReturnId as string;
    byReturn.set(id, [...(byReturn.get(id) ?? []), note]);
  }
  return byReturn;
}
