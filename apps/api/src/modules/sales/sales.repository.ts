import type { PaymentMethodKind, Sale, TaxCategory } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

const iso = (column: string) => sql<string>`to_json(${sql.ref(column)})#>>'{}'`;
const text = (column: string) => sql<string>`${sql.ref(column)}::text`;

/**
 * Holds the idempotency key until the transaction ends: two submissions of the same sale wait for each other, and
 * the second finds what the first made.
 */
export async function lockIdempotencyKey(db: Queryable, key: string): Promise<void> {
  await sql`SELECT pg_advisory_xact_lock(hashtext('pms.sale'), hashtext(${key}))`.execute(db);
}

/** The sale an idempotency key made, if any, wherever it was made. */
export async function findSaleByKey(
  db: Queryable,
  key: string,
): Promise<{ id: string; number: string; branchId: string; requestHash: string } | undefined> {
  return db
    .selectFrom('sale')
    .select(['id', 'number', 'branch_id as branchId', 'request_hash as requestHash'])
    .where('idempotency_key', '=', key)
    .executeTakeFirst();
}

/** The sale a paper slip was already entered as at the branch (#164), compared as the unique index compares it. */
export async function findSaleBySlip(
  db: Queryable,
  branchId: string,
  slip: string,
): Promise<{ number: string } | undefined> {
  return db
    .selectFrom('sale')
    .select('number')
    .where('branch_id', '=', branchId)
    .where('paper_slip', 'is not', null)
    .where(sql<string>`paper_slip_key(paper_slip)`, '=', sql<string>`paper_slip_key(${slip})`)
    .executeTakeFirst();
}

export async function newIds(db: Queryable, count: number): Promise<string[]> {
  const rows = await sql<{ id: string }>`SELECT uuidv7() AS id FROM generate_series(1, ${count}::int)`.execute(db);
  return rows.rows.map((row) => row.id);
}

export interface NewSale {
  id: string;
  number: string;
  branchId: string;
  shiftId: string;
  businessDate: string;
  subtotal: string;
  taxTotal: string;
  rounding: string;
  total: string;
  discountTotal: string;
  discountApprovalId: string | null;
  customerId: string | null;
  prescriptionId: string | null;
  verifiedBy: string | null;
  verificationApprovalId: string | null;
  idempotencyKey: string;
  requestHash: string;
  userId: string;
  /** A paper sale entered afterwards (#164). */
  lateEntry: { occurredAt: string; paperSlip: string } | null;
}

export interface NewSaleLine {
  id: string;
  lineNo: number;
  productId: string;
  unitId: string;
  quantity: number;
  baseQuantity: number;
  unitPrice: string;
  taxCategory: TaxCategory;
  taxRate: string;
  taxAmount: string;
  discount: string;
  saleDiscount: string;
  lineTotal: string;
  fefoOverrideReason: string | null;
  prescriptionItemId: string | null;
}

export interface NewSaleLineLot {
  saleLineId: string;
  lotId: string;
  locationId: string;
  baseQuantity: number;
  unitCost: string;
}

export interface NewSalePayment {
  methodId: string;
  amount: string;
  reference: string | null;
  payer: string | null;
  tendered: string | null;
  change: string | null;
}

/** The sale with its lines, lots and payments; it must add up by the time the transaction commits. */
export async function insertSale(
  db: Queryable,
  sale: NewSale,
  lines: readonly NewSaleLine[],
  lots: readonly NewSaleLineLot[],
  payments: readonly NewSalePayment[],
): Promise<void> {
  await db
    .insertInto('sale')
    .values({
      id: sale.id,
      number: sale.number,
      branch_id: sale.branchId,
      shift_id: sale.shiftId,
      business_date: sale.businessDate,
      subtotal: sale.subtotal,
      tax_total: sale.taxTotal,
      rounding: sale.rounding,
      total: sale.total,
      discount_total: sale.discountTotal,
      discount_approval_id: sale.discountApprovalId,
      customer_id: sale.customerId,
      prescription_id: sale.prescriptionId,
      verified_by: sale.verifiedBy,
      verification_approval_id: sale.verificationApprovalId,
      idempotency_key: sale.idempotencyKey,
      request_hash: sale.requestHash,
      created_by: sale.userId,
      occurred_at: sale.lateEntry?.occurredAt ?? null,
      paper_slip: sale.lateEntry?.paperSlip ?? null,
    })
    .execute();
  await db
    .insertInto('sale_line')
    .values(
      lines.map((line) => ({
        id: line.id,
        sale_id: sale.id,
        line_no: line.lineNo,
        product_id: line.productId,
        product_unit_id: line.unitId,
        quantity: line.quantity,
        base_quantity: line.baseQuantity,
        unit_price: line.unitPrice,
        tax_category: line.taxCategory,
        tax_rate: line.taxRate,
        tax_amount: line.taxAmount,
        discount: line.discount,
        sale_discount: line.saleDiscount,
        line_total: line.lineTotal,
        fefo_override_reason: line.fefoOverrideReason,
        prescription_item_id: line.prescriptionItemId,
      })),
    )
    .execute();
  await db
    .insertInto('sale_line_lot')
    .values(
      lots.map((lot) => ({
        sale_line_id: lot.saleLineId,
        lot_id: lot.lotId,
        location_id: lot.locationId,
        base_quantity: lot.baseQuantity,
        unit_cost: lot.unitCost,
      })),
    )
    .execute();
  await db
    .insertInto('sale_payment')
    .values(
      payments.map((payment) => ({
        sale_id: sale.id,
        payment_method_id: payment.methodId,
        amount: payment.amount,
        reference: payment.reference,
        payer: payment.payer,
        tendered: payment.tendered,
        change_given: payment.change,
      })),
    )
    .execute();
}

export interface SaleHeaderRow {
  id: string;
  number: string;
  businessDate: string;
  shiftId: string;
  soldBy: { id: string; name: string };
  createdAt: string;
  discountTotal: string;
  subtotal: string;
  taxTotal: string;
  rounding: string;
  total: string;
  customer: { id: string; code: string; name: string } | null;
  lateEntry: Sale['lateEntry'];
  /** Without the allergy check, which the patients module keeps (`allergyCheckOf`). */
  dispensing: Omit<NonNullable<Sale['dispensing']>, 'allergyCheck'> | null;
}

export async function findSaleHeader(db: Queryable, branchId: string, id: string): Promise<SaleHeaderRow | undefined> {
  const row = await db
    .selectFrom('sale as s')
    .innerJoin('app_user as u', 'u.id', 's.created_by')
    .leftJoin('customer as c', 'c.id', 's.customer_id')
    .leftJoin('prescription as rx', 'rx.id', 's.prescription_id')
    .leftJoin('patient as pt', 'pt.id', 'rx.patient_id')
    .leftJoin('prescriber as pr', 'pr.id', 'rx.prescriber_id')
    .leftJoin('app_user as vu', 'vu.id', 's.verified_by')
    .select([
      's.id',
      's.number',
      'c.id as customerId',
      'c.code as customerCode',
      'c.name as customerName',
      iso('s.business_date').as('businessDate'),
      's.shift_id as shiftId',
      'u.id as userId',
      'u.full_name as userName',
      iso('s.created_at').as('createdAt'),
      text('s.discount_total').as('discountTotal'),
      text('s.subtotal').as('subtotal'),
      text('s.tax_total').as('taxTotal'),
      text('s.rounding').as('rounding'),
      text('s.total').as('total'),
      sql<SaleHeaderRow['lateEntry']>`CASE WHEN s.occurred_at IS NULL THEN NULL ELSE json_build_object(
        'occurredAt', to_json(s.occurred_at)#>>'{}', 'paperSlip', s.paper_slip) END`.as('lateEntry'),
      sql<SaleHeaderRow['dispensing']>`CASE WHEN rx.id IS NULL THEN NULL ELSE json_build_object(
        'prescription', json_build_object('id', rx.id, 'number', rx.number, 'kind', rx.kind,
          'serialNumber', rx.serial_number),
        'patient', json_build_object('id', pt.id, 'code', pt.code, 'fullName', pt.full_name),
        'prescriber', json_build_object('id', pr.id, 'fullName', pr.full_name, 'licenceNumber', pr.licence_number),
        'verifiedBy', json_build_object('id', vu.id, 'name', vu.full_name)) END`.as('dispensing'),
    ])
    .where('s.id', '=', id)
    .where('s.branch_id', '=', branchId)
    .executeTakeFirst();
  if (!row) return undefined;
  const { userId, userName, customerId, customerCode, customerName, ...header } = row;
  const customer =
    customerId && customerCode && customerName ? { id: customerId, code: customerCode, name: customerName } : null;
  return { ...header, soldBy: { id: userId, name: userName }, customer };
}

export interface SaleLineRow {
  id: string;
  lineNo: number;
  product: { id: string; internalCode: string; brandName: string };
  unit: { id: string; nameEn: string; nameAm: string | null; factor: number };
  quantity: number;
  baseQuantity: number;
  unitPrice: string;
  taxCategory: TaxCategory;
  taxRate: string;
  taxAmount: string;
  discount: string;
  saleDiscount: string;
  lineTotal: string;
  fefoOverrideReason: string | null;
  prescriptionItem: { id: string; lineNo: number } | null;
}

export async function findSaleLines(db: Queryable, saleId: string): Promise<SaleLineRow[]> {
  const rows = await db
    .selectFrom('sale_line as l')
    .innerJoin('product as p', 'p.id', 'l.product_id')
    .innerJoin('product_unit as u', 'u.id', 'l.product_unit_id')
    .leftJoin('prescription_item as pi', 'pi.id', 'l.prescription_item_id')
    .select([
      'l.id',
      'l.line_no as lineNo',
      'p.id as productId',
      'p.internal_code as internalCode',
      'p.brand_name as brandName',
      'u.id as unitId',
      'u.name_en as nameEn',
      'u.name_am as nameAm',
      'u.factor',
      'l.quantity',
      'l.base_quantity as baseQuantity',
      text('l.unit_price').as('unitPrice'),
      sql<TaxCategory>`l.tax_category`.as('taxCategory'),
      text('l.tax_rate').as('taxRate'),
      text('l.tax_amount').as('taxAmount'),
      text('l.discount').as('discount'),
      text('l.sale_discount').as('saleDiscount'),
      text('l.line_total').as('lineTotal'),
      'l.fefo_override_reason as fefoOverrideReason',
      'pi.id as itemId',
      'pi.line_no as itemLineNo',
    ])
    .where('l.sale_id', '=', saleId)
    .orderBy('l.line_no')
    .execute();
  return rows.map(
    ({ productId, internalCode, brandName, unitId, nameEn, nameAm, factor, itemId, itemLineNo, ...line }) => ({
      ...line,
      prescriptionItem: itemId && itemLineNo ? { id: itemId, lineNo: itemLineNo } : null,
      product: { id: productId, internalCode, brandName },
      unit: { id: unitId, nameEn, nameAm, factor },
    }),
  );
}

export interface SaleLineLotRow {
  saleLineId: string;
  lotId: string;
  batchNo: string;
  expiryDate: string;
  locationId: string;
  quantity: number;
  unitCost: string;
}

/** The lots of the sale's lines, first to expire first. */
export async function findSaleLineLots(db: Queryable, saleId: string): Promise<SaleLineLotRow[]> {
  return db
    .selectFrom('sale_line_lot as sl')
    .innerJoin('sale_line as l', 'l.id', 'sl.sale_line_id')
    .innerJoin('lot', 'lot.id', 'sl.lot_id')
    .innerJoin('batch as b', 'b.id', 'lot.batch_id')
    .select([
      'sl.sale_line_id as saleLineId',
      'sl.lot_id as lotId',
      'b.batch_no as batchNo',
      iso('b.expiry_date').as('expiryDate'),
      'sl.location_id as locationId',
      'sl.base_quantity as quantity',
      text('sl.unit_cost').as('unitCost'),
    ])
    .where('l.sale_id', '=', saleId)
    .orderBy('b.expiry_date')
    .orderBy('sl.lot_id')
    .orderBy('sl.location_id')
    .execute();
}

export interface SalePaymentRow {
  method: { id: string; code: string; nameEn: string; nameAm: string | null; kind: PaymentMethodKind };
  amount: string;
  reference: string | null;
  payer: string | null;
  tendered: string | null;
  change: string | null;
}

/** The sale's payments in counter order. */
export async function findSalePayments(db: Queryable, saleId: string): Promise<SalePaymentRow[]> {
  const rows = await db
    .selectFrom('sale_payment as sp')
    .innerJoin('payment_method as m', 'm.id', 'sp.payment_method_id')
    .select([
      'm.id',
      'm.code',
      'm.name_en as nameEn',
      'm.name_am as nameAm',
      sql<PaymentMethodKind>`m.kind`.as('kind'),
      text('sp.amount').as('amount'),
      'sp.reference',
      'sp.payer',
      sql<string | null>`sp.tendered::text`.as('tendered'),
      sql<string | null>`sp.change_given::text`.as('change'),
    ])
    .where('sp.sale_id', '=', saleId)
    .orderBy('m.sort_order')
    .orderBy('m.code')
    .execute();
  return rows.map(({ id, code, nameEn, nameAm, kind, ...payment }) => ({
    ...payment,
    method: { id, code, nameEn, nameAm, kind },
  }));
}

export async function insertSaleReceipt(
  db: Queryable,
  receipt: { saleId: string; issuer: 'internal'; fiscalNumber: string | null; fiscalQr: string | null },
): Promise<void> {
  await db
    .insertInto('sale_receipt')
    .values({
      sale_id: receipt.saleId,
      issuer: receipt.issuer,
      fiscal_number: receipt.fiscalNumber,
      fiscal_qr: receipt.fiscalQr,
    })
    .execute();
}

export interface SaleReceiptRow {
  issuer: 'internal';
  fiscalNumber: string | null;
  fiscalQr: string | null;
  issuedAt: string;
  prints: number;
}

/** How a sale's receipt was issued, and how many times it was printed. */
export async function findSaleReceipt(db: Queryable, saleId: string): Promise<SaleReceiptRow | undefined> {
  return db
    .selectFrom('sale_receipt as r')
    .select([
      sql<'internal'>`r.issuer`.as('issuer'),
      'r.fiscal_number as fiscalNumber',
      'r.fiscal_qr as fiscalQr',
      iso('r.issued_at').as('issuedAt'),
      sql<number>`(SELECT count(*)::int FROM receipt_print p WHERE p.sale_id = r.sale_id)`.as('prints'),
    ])
    .where('r.sale_id', '=', saleId)
    .executeTakeFirst();
}

/**
 * Records the next print of a receipt, numbered from 1. Prints of the same receipt wait for each other until commit,
 * so two at once cannot both be the original.
 */
export async function insertReceiptPrint(
  db: Queryable,
  print: { saleId: string; width: '58' | '80'; language: 'am' | 'en'; userId: string },
): Promise<number> {
  await sql`SELECT pg_advisory_xact_lock(hashtext('pms.receipt'), hashtext(${print.saleId}))`.execute(db);
  const row = await db
    .insertInto('receipt_print')
    .values((eb) => ({
      sale_id: print.saleId,
      print_no: eb
        .selectFrom('receipt_print')
        .select(sql<number>`coalesce(max(print_no), 0) + 1`.as('next'))
        .where('sale_id', '=', print.saleId),
      width: print.width,
      language: print.language,
      printed_by: print.userId,
    }))
    .returning('print_no')
    .executeTakeFirstOrThrow();
  return row.print_no;
}
