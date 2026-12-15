import type { DispensingLabel } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** What every dispensing label of a document shares: the dispensing, its prescription, patient and pharmacist. */
export interface LabelHeader {
  id: string;
  number: string;
  /** The sale's business date; an order's is its verification, in the branch's time zone (set by the service). */
  businessDate: string | null;
  verifiedAt: string | null;
  /** Why labels cannot be printed, if they cannot. */
  blocked: 'voided' | 'cancelled' | 'not_verified' | null;
  /** The other document of the same dispensing: a sale's order, or an order's sale. */
  saleId: string | null;
  orderId: string | null;
  prescription: { id: string; number: string; prescriber: string } | null;
  patient: { id: string; code: string; fullName: string } | null;
  pharmacist: { id: string; name: string } | null;
}

const prescriptionJson = sql<LabelHeader['prescription']>`CASE WHEN rx.id IS NULL THEN NULL ELSE
  json_build_object('id', rx.id, 'number', rx.number, 'prescriber', pr.full_name) END`;
const patientJson = sql<LabelHeader['patient']>`CASE WHEN pt.id IS NULL THEN NULL ELSE
  json_build_object('id', pt.id, 'code', pt.code, 'fullName', pt.full_name) END`;
const pharmacistJson = sql<LabelHeader['pharmacist']>`CASE WHEN vu.id IS NULL THEN NULL ELSE
  json_build_object('id', vu.id, 'name', vu.full_name) END`;

/** A sale of the branch as its labels need it. */
export async function findSaleLabelHeader(
  db: Queryable,
  branchId: string,
  saleId: string,
): Promise<LabelHeader | undefined> {
  const { rows } = await sql<LabelHeader>`
    SELECT s.id, s.number, to_json(s.business_date)#>>'{}' AS "businessDate", NULL AS "verifiedAt",
      CASE WHEN EXISTS (SELECT 1 FROM sale_void v WHERE v.sale_id = s.id) THEN 'voided' END AS blocked,
      s.id AS "saleId", (SELECT d.id FROM dispensing_order d WHERE d.sale_id = s.id) AS "orderId",
      ${prescriptionJson} AS prescription, ${patientJson} AS patient, ${pharmacistJson} AS pharmacist
    FROM sale s
    LEFT JOIN prescription rx ON rx.id = s.prescription_id
    LEFT JOIN patient pt ON pt.id = rx.patient_id
    LEFT JOIN prescriber pr ON pr.id = rx.prescriber_id
    LEFT JOIN app_user vu ON vu.id = s.verified_by
    WHERE s.id = ${saleId} AND s.branch_id = ${branchId}`.execute(db);
  return rows[0];
}

/** A dispensing order of the branch as its labels need it. Once paid, its date is its sale's. */
export async function findOrderLabelHeader(
  db: Queryable,
  branchId: string,
  orderId: string,
): Promise<LabelHeader | undefined> {
  const { rows } = await sql<LabelHeader>`
    SELECT d.id, d.number, to_json(s.business_date)#>>'{}' AS "businessDate",
      to_json(d.verified_at)#>>'{}' AS "verifiedAt",
      CASE WHEN d.status = 'cancelled' THEN 'cancelled'
        WHEN d.status = 'open' THEN 'not_verified'
        WHEN EXISTS (SELECT 1 FROM sale_void v WHERE v.sale_id = d.sale_id) THEN 'voided' END AS blocked,
      d.sale_id AS "saleId", d.id AS "orderId",
      ${prescriptionJson} AS prescription, ${patientJson} AS patient, ${pharmacistJson} AS pharmacist
    FROM dispensing_order d
    LEFT JOIN sale s ON s.id = d.sale_id
    LEFT JOIN prescription rx ON rx.id = d.prescription_id
    LEFT JOIN patient pt ON pt.id = rx.patient_id
    LEFT JOIN prescriber pr ON pr.id = rx.prescriber_id
    LEFT JOIN app_user vu ON vu.id = d.verified_by
    WHERE d.id = ${orderId} AND d.branch_id = ${branchId}`.execute(db);
  return rows[0];
}

const labelColumns = sql`
  json_build_object('id', p.id, 'internalCode', p.internal_code, 'brandName', p.brand_name,
    'strength', p.strength_text, 'genericName', g.inn_name, 'productClass', p.product_class) AS product,
  json_build_object('nameEn', u.name_en, 'nameAm', u.name_am) AS unit,
  pi.dose, pi.frequency, pi.duration, pi.instructions,
  CASE WHEN r.id IS NULL THEN NULL ELSE json_build_object('nameEn', r.name_en, 'nameAm', r.name_am) END AS route,
  CASE WHEN sc.id IS NULL THEN NULL ELSE json_build_object('nameEn', sc.name_en, 'nameAm', sc.name_am) END AS storage`;

type LabelRow = Omit<DispensingLabel, 'frequencyText'>;

/** The lines of a sale that give a prescription item, in line order, with the batches each was given from. */
export async function findSaleLabelLines(db: Queryable, saleId: string): Promise<LabelRow[]> {
  const { rows } = await sql<LabelRow>`
    SELECT sl.line_no AS "lineNo", sl.quantity, sl.base_quantity AS "baseQuantity", ${labelColumns},
      coalesce((
        SELECT json_agg(json_build_object('batchNo', b.batch_no, 'expiryDate', to_json(b.expiry_date)#>>'{}',
          'expiryPrecision', b.expiry_precision) ORDER BY b.expiry_date, b.batch_no)
        FROM (SELECT DISTINCT l.batch_id FROM sale_line_lot sll JOIN lot l ON l.id = sll.lot_id
          WHERE sll.sale_line_id = sl.id) given
        JOIN batch b ON b.id = given.batch_id
      ), '[]') AS batches
    FROM sale_line sl
    JOIN prescription_item pi ON pi.id = sl.prescription_item_id
    JOIN product p ON p.id = sl.product_id
    JOIN product_unit u ON u.id = sl.product_unit_id
    LEFT JOIN generic g ON g.id = p.generic_id
    LEFT JOIN administration_route r ON r.id = pi.route_id
    LEFT JOIN storage_condition sc ON sc.id = p.storage_condition_id
    WHERE sl.sale_id = ${saleId}
    ORDER BY sl.line_no`.execute(db);
  return rows;
}

/** The lines of a dispensing order that give a prescription item, in line order; no batch is chosen until paid. */
export async function findOrderLabelLines(db: Queryable, orderId: string): Promise<LabelRow[]> {
  const { rows } = await sql<LabelRow>`
    SELECT ol.line_no AS "lineNo", ol.quantity, ol.quantity * u.factor AS "baseQuantity", ${labelColumns},
      '[]'::json AS batches
    FROM dispensing_order_line ol
    JOIN prescription_item pi ON pi.id = ol.prescription_item_id
    JOIN product_unit u ON u.id = ol.product_unit_id
    JOIN product p ON p.id = u.product_id
    LEFT JOIN generic g ON g.id = p.generic_id
    LEFT JOIN administration_route r ON r.id = pi.route_id
    LEFT JOIN storage_condition sc ON sc.id = p.storage_condition_id
    WHERE ol.dispensing_order_id = ${orderId}
    ORDER BY ol.line_no`.execute(db);
  return rows;
}

/** The documents of one dispensing: an order and the sale its payment completed count as one. */
export interface Dispensing {
  saleId: string | null;
  orderId: string | null;
}

/** How many times labels of a dispensing were printed. */
export async function countLabelPrints(db: Queryable, dispensing: Dispensing): Promise<number> {
  const { rows } = await sql<{ n: number }>`
    SELECT count(*)::integer AS n FROM dispensing_label_print
    WHERE sale_id = ${dispensing.saleId} OR dispensing_order_id = ${dispensing.orderId}`.execute(db);
  return rows[0]?.n ?? 0;
}

/**
 * Holds the dispensing's prints still until the transaction ends, so two prints at once are numbered one after the
 * other. The key is the order where there is one (its sale's prints count with it), the sale otherwise.
 */
export async function lockDispensing(db: Queryable, dispensing: Dispensing): Promise<void> {
  const key = dispensing.orderId ?? dispensing.saleId;
  await sql`SELECT pg_advisory_xact_lock(hashtext('pms.labels'), hashtext(${key}))`.execute(db);
}

export async function insertLabelPrint(
  db: Queryable,
  print: {
    branchId: string;
    saleId: string | null;
    orderId: string | null;
    printNo: number;
    lineNos: number[];
    userId: string;
  },
): Promise<void> {
  await db
    .insertInto('dispensing_label_print')
    .values({
      branch_id: print.branchId,
      sale_id: print.saleId,
      dispensing_order_id: print.orderId,
      print_no: print.printNo,
      line_nos: print.lineNos,
      printed_by: print.userId,
    })
    .execute();
}
