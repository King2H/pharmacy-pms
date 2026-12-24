import type {
  ControlledRegisterEntry,
  ControlledRegisterProduct,
  DispensingRecord,
  RegisterEntryKind,
} from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/**
 * The registers (#114), read from the ledger and the sales: the controlled drug register from
 * `controlled_register_entry` (the ledger's movements of controlled batches, migration 0038), and the prescription
 * register from the sales that dispensed a prescription.
 */

/** The register's kind of each document type that moves stock. */
const KINDS: Readonly<Record<string, RegisterEntryKind>> = {
  OPN: 'opening',
  GRN: 'receipt',
  SAL: 'sale',
  VOD: 'void',
  SRT: 'return',
  ADJ: 'adjustment',
  CNT: 'count',
  DSP: 'disposal',
  SUR: 'supplier_return',
  BCR: 'batch_correction',
};
export const entryKind = (docType: string): RegisterEntryKind => KINDS[docType] ?? 'other';

export interface RegisterPeriod {
  from: string;
  to: string;
  productId?: string | undefined;
}

type ProductTotals = Omit<ControlledRegisterProduct, 'entries'>;

/** The controlled products held or moved in the period, with what was held before it and what came and went. */
export async function findRegisterProducts(
  db: Queryable,
  branchId: string,
  period: RegisterPeriod,
): Promise<ProductTotals[]> {
  const rows = await sql<ProductTotals>`
    SELECT jsonb_build_object('id', p.id, 'internalCode', p.internal_code, 'brandName', p.brand_name,
        'strength', p.strength_text, 'controlledSchedule', p.controlled_schedule) AS product,
      coalesce(sum(e.qty) FILTER (WHERE e.business_date < ${period.from}::date), 0)::int AS opening,
      -- A batch correction (#167) moves stock from one batch to another of the product: nothing came or went.
      coalesce(sum(e.qty) FILTER (WHERE e.business_date >= ${period.from}::date AND e.qty > 0
        AND e.doc_type <> 'BCR'), 0)::int AS received,
      coalesce(-sum(e.qty) FILTER (WHERE e.business_date >= ${period.from}::date AND e.qty < 0
        AND e.doc_type <> 'BCR'), 0)::int AS issued,
      coalesce(sum(e.qty), 0)::int AS closing
    FROM controlled_register_entry e
    JOIN product p ON p.id = e.product_id
    WHERE e.branch_id = ${branchId} AND e.business_date <= ${period.to}::date
      AND (${period.productId ?? null}::uuid IS NULL OR e.product_id = ${period.productId ?? null}::uuid)
    GROUP BY p.id
    HAVING coalesce(sum(e.qty) FILTER (WHERE e.business_date < ${period.from}::date), 0) <> 0
      OR count(*) FILTER (WHERE e.business_date >= ${period.from}::date) > 0
    ORDER BY p.brand_name, p.id`.execute(db);
  return rows.rows;
}

interface EntryRow extends Omit<ControlledRegisterEntry, 'kind'> {
  productId: string;
}

/**
 * The period's entries, product by product, in the order they count: by business date, then as recorded. The
 * balances run over every entry before them, so the first balance of a product is its opening plus that entry.
 */
export async function findRegisterEntries(
  db: Queryable,
  branchId: string,
  period: RegisterPeriod,
  withPatient: boolean,
): Promise<(ControlledRegisterEntry & { productId: string })[]> {
  const rows = await sql<EntryRow & { docType: string }>`
    WITH ordered AS (
      SELECT e.*,
        sum(e.qty) OVER (PARTITION BY e.product_id ORDER BY e.business_date, e.created_at, e.doc_id, e.batch_id
          ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)::int AS balance,
        sum(e.qty) OVER (PARTITION BY e.batch_id ORDER BY e.business_date, e.created_at, e.doc_id
          ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)::int AS batch_balance
      FROM controlled_register_entry e
      WHERE e.branch_id = ${branchId} AND e.business_date <= ${period.to}::date
        AND (${period.productId ?? null}::uuid IS NULL OR e.product_id = ${period.productId ?? null}::uuid)
    ),
    entry AS (
      SELECT o.*,
        CASE o.doc_type WHEN 'SAL' THEN o.doc_id WHEN 'VOD' THEN o.doc_id
          WHEN 'SRT' THEN (SELECT r.sale_id FROM sale_return r WHERE r.id = o.doc_id) END AS sale_id
      FROM ordered o
      WHERE o.business_date >= ${period.from}::date
    )
    SELECT e.product_id AS "productId", e.business_date::text AS "businessDate",
      to_json(e.created_at)#>>'{}' AS at, e.doc_type AS "docType",
      jsonb_build_object('type', e.doc_type, 'id', e.doc_id, 'number', CASE e.doc_type
        WHEN 'OPN' THEN (SELECT x.number FROM opening_stock x WHERE x.id = e.doc_id)
        WHEN 'GRN' THEN (SELECT x.number FROM goods_receipt x WHERE x.id = e.doc_id)
        WHEN 'SAL' THEN (SELECT x.number FROM sale x WHERE x.id = e.doc_id)
        WHEN 'VOD' THEN (SELECT x.number FROM sale_void x WHERE x.sale_id = e.doc_id)
        WHEN 'SRT' THEN (SELECT x.number FROM sale_return x WHERE x.id = e.doc_id)
        WHEN 'ADJ' THEN (SELECT x.number FROM stock_adjustment x WHERE x.id = e.doc_id)
        WHEN 'CNT' THEN (SELECT x.number FROM stock_count x WHERE x.id = e.doc_id)
        WHEN 'DSP' THEN (SELECT x.number FROM disposal x WHERE x.id = e.doc_id)
        WHEN 'SUR' THEN (SELECT x.number FROM supplier_return x WHERE x.id = e.doc_id)
        WHEN 'BCR' THEN (SELECT x.number FROM batch_correction x WHERE x.id = e.doc_id)
      END) AS document,
      jsonb_build_object('id', b.id, 'batchNo', b.batch_no, 'expiryDate', b.expiry_date,
        'expiryPrecision', b.expiry_precision) AS batch,
      greatest(e.qty, 0) AS "quantityIn", greatest(-e.qty, 0) AS "quantityOut",
      e.balance, e.batch_balance AS "batchBalance",
      CASE e.doc_type
        WHEN 'GRN' THEN (SELECT s.name || coalesce(' (' || g.supplier_invoice_no || ')', '')
          FROM goods_receipt g JOIN supplier s ON s.id = g.supplier_id WHERE g.id = e.doc_id)
        WHEN 'SUR' THEN (SELECT s.name FROM supplier_return r JOIN supplier s ON s.id = r.supplier_id
          WHERE r.id = e.doc_id)
        WHEN 'VOD' THEN sale.number
        WHEN 'SRT' THEN sale.number
      END AS party,
      CASE e.doc_type
        WHEN 'ADJ' THEN (SELECT x.reason || ': ' || x.note FROM stock_adjustment x WHERE x.id = e.doc_id)
        WHEN 'CNT' THEN (SELECT x.controlled_sign_off_note FROM stock_count x WHERE x.id = e.doc_id)
        WHEN 'DSP' THEN (SELECT x.method || coalesce(': ' || x.authority_reference, '') FROM disposal x
          WHERE x.id = e.doc_id)
        WHEN 'SUR' THEN (SELECT x.reason FROM supplier_return x WHERE x.id = e.doc_id)
        WHEN 'VOD' THEN (SELECT x.reason FROM sale_void x WHERE x.sale_id = e.doc_id)
        WHEN 'SRT' THEN (SELECT x.reason FROM sale_return x WHERE x.id = e.doc_id)
        WHEN 'BCR' THEN (SELECT x.reason FROM batch_correction x WHERE x.id = e.doc_id)
      END AS reason,
      CASE WHEN rx.id IS NULL THEN NULL ELSE jsonb_build_object(
        'sale', jsonb_build_object('id', sale.id, 'number', sale.number),
        'prescription', jsonb_build_object('id', rx.id, 'number', rx.number, 'serialNumber', rx.serial_number),
        'patient', CASE WHEN ${withPatient} THEN jsonb_build_object('id', pt.id, 'code', pt.code,
          'fullName', pt.full_name, 'idType', pt.id_type, 'idNumber', pt.id_number) END,
        'prescriber', jsonb_build_object('fullName', pr.full_name, 'licenceNumber', pr.licence_number),
        'verifiedBy', jsonb_build_object('id', verifier.id, 'name', verifier.full_name)
      ) END AS dispensing,
      recorder.full_name AS by
    FROM entry e
    JOIN batch b ON b.id = e.batch_id
    LEFT JOIN sale ON sale.id = e.sale_id
    LEFT JOIN prescription rx ON rx.id = sale.prescription_id
    LEFT JOIN patient pt ON pt.id = rx.patient_id
    LEFT JOIN prescriber pr ON pr.id = rx.prescriber_id
    LEFT JOIN app_user verifier ON verifier.id = sale.verified_by
    LEFT JOIN app_user recorder ON recorder.id = e.created_by
    ORDER BY e.product_id, e.business_date, e.created_at, e.doc_id, e.batch_id`.execute(db);
  return rows.rows.map(({ docType, ...row }) => ({ ...row, kind: entryKind(docType) }));
}

export interface DispensingFilter {
  from: string | null;
  to: string | null;
  patientId?: string;
  productId?: string | undefined;
  kind?: DispensingRecord['prescription']['kind'] | undefined;
  page: number;
  pageSize: number;
}

/**
 * The sales of the branch that dispensed a prescription, newest first, each with the lines it gave from it. A void
 * keeps the sale in the register, marked: it was dispensed, then given back.
 */
export async function findDispensingRecords(
  db: Queryable,
  branchId: string,
  filter: DispensingFilter,
  withPatient: boolean,
): Promise<{ entries: DispensingRecord[]; total: number }> {
  const where = sql`s.branch_id = ${branchId} AND s.prescription_id IS NOT NULL
    ${filter.from ? sql`AND s.business_date >= ${filter.from}::date` : sql``}
    ${filter.to ? sql`AND s.business_date <= ${filter.to}::date` : sql``}
    ${filter.patientId ? sql`AND rx.patient_id = ${filter.patientId}` : sql``}
    ${filter.kind ? sql`AND rx.kind = ${filter.kind}` : sql``}
    ${
      filter.productId
        ? sql`AND EXISTS (SELECT 1 FROM sale_line l WHERE l.sale_id = s.id AND l.prescription_item_id IS NOT NULL
            AND l.product_id = ${filter.productId})`
        : sql``
    }`;
  const from = sql`FROM sale s JOIN prescription rx ON rx.id = s.prescription_id`;
  const [rows, count] = await Promise.all([
    sql<DispensingRecord>`
      SELECT jsonb_build_object('id', s.id, 'number', s.number) AS sale, s.business_date::text AS "businessDate",
        to_json(s.created_at)#>>'{}' AS at,
        EXISTS (SELECT 1 FROM sale_void v WHERE v.sale_id = s.id) AS voided,
        jsonb_build_object('id', rx.id, 'number', rx.number, 'kind', rx.kind, 'serialNumber', rx.serial_number,
          'issueDate', rx.issue_date) AS prescription,
        CASE WHEN ${withPatient} THEN jsonb_build_object('id', pt.id, 'code', pt.code, 'fullName', pt.full_name)
          END AS patient,
        jsonb_build_object('fullName', pr.full_name, 'licenceNumber', pr.licence_number) AS prescriber,
        jsonb_build_object('id', verifier.id, 'name', verifier.full_name) AS "verifiedBy",
        (SELECT jsonb_agg(jsonb_build_object(
            'product', jsonb_build_object('id', p.id, 'internalCode', p.internal_code, 'brandName', p.brand_name,
              'productClass', p.product_class),
            'baseQuantity', l.base_quantity, 'itemLineNo', i.line_no) ORDER BY l.line_no)
          FROM sale_line l
          JOIN prescription_item i ON i.id = l.prescription_item_id
          JOIN product p ON p.id = l.product_id
          WHERE l.sale_id = s.id) AS lines
      ${from}
      JOIN patient pt ON pt.id = rx.patient_id
      JOIN prescriber pr ON pr.id = rx.prescriber_id
      JOIN app_user verifier ON verifier.id = s.verified_by
      WHERE ${where}
      ORDER BY s.business_date DESC, s.created_at DESC, s.id
      LIMIT ${filter.pageSize} OFFSET ${(filter.page - 1) * filter.pageSize}`.execute(db),
    sql<{ total: number }>`SELECT count(*)::int AS total ${from} WHERE ${where}`.execute(db),
  ]);
  return { entries: rows.rows, total: count.rows[0]?.total ?? 0 };
}

export async function patientExists(db: Queryable, patientId: string): Promise<boolean> {
  const row = await db.selectFrom('patient').select('id').where('id', '=', patientId).executeTakeFirst();
  return row !== undefined;
}

export async function isControlledProduct(db: Queryable, productId: string): Promise<boolean | undefined> {
  const row = await db.selectFrom('product').select('product_class').where('id', '=', productId).executeTakeFirst();
  return row === undefined ? undefined : row.product_class === 'controlled';
}
