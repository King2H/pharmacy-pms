import type { ExceptionDocument, ExceptionKind } from '@pms/shared';
import { sql, type RawBuilder } from 'kysely';
import type { Queryable } from '../../db/tx.js';

/** The period and branch (null: every branch) the exceptions are read for. */
export interface ExceptionScope {
  from: string;
  to: string;
  branchId: string | null;
}

const inScope = (p: ExceptionScope, branch: RawBuilder<unknown>, day: RawBuilder<unknown>) =>
  sql`(${p.branchId}::uuid IS NULL OR ${branch} = ${p.branchId}::uuid)
      AND ${day} BETWEEN ${p.from}::date AND ${p.to}::date`;

const approver = sql`(SELECT u.full_name FROM approval a JOIN app_user u ON u.id = a.approved_by WHERE a.id = x.approval_id)`;
const notVoided = sql`NOT EXISTS (SELECT 1 FROM sale_void v WHERE v.sale_id = x.id)`;

/** A day of a timestamp, in the time zone of its branch. */
const dayOf = (at: RawBuilder<unknown>) =>
  sql`(${at} AT TIME ZONE (SELECT b.time_zone FROM branch b WHERE b.id = x.branch_id))::date`;

/**
 * Every exception of the period, one row per document: who it is charged to, its kind and its figures. Shifts are
 * the user's own; voids, returns and adjustments are charged to who made them; discounts and their approvals to the
 * seller (voided sales left out: nothing was given away); FEFO overrides come from the audit log, reference
 * overrides from their approvals, allergy overrides from the checks kept at verification (charged to the pharmacist
 * who verified; the reason's code only, the note is health information), late entries to who entered the paper sale.
 */
function facts(p: ExceptionScope) {
  return sql`
    SELECT x.user_id AS "userId", CASE WHEN x.variance < 0 THEN 'shortage' ELSE 'overage' END AS kind,
           'shift' AS "docType", x.id AS "docId", x.number, x.business_date AS day, x.branch_id,
           abs(x.variance) AS amount, x.variance_note AS note, NULL::text AS "approvedBy"
    FROM shift x
    WHERE x.status = 'closed' AND x.variance <> 0 AND ${inScope(p, sql`x.branch_id`, sql`x.business_date`)}
    UNION ALL
    SELECT x.created_by, 'void', 'sale_void', x.sale_id, x.number, x.business_date, x.branch_id,
           (SELECT s.total FROM sale s WHERE s.id = x.sale_id), x.reason, ${approver}
    FROM sale_void x
    WHERE ${inScope(p, sql`x.branch_id`, sql`x.business_date`)}
    UNION ALL
    SELECT x.created_by, 'return', 'sale_return', x.id, x.number, x.business_date, x.branch_id, x.total, x.reason, NULL
    FROM sale_return x
    WHERE ${inScope(p, sql`x.branch_id`, sql`x.business_date`)}
    UNION ALL
    SELECT x.created_by, 'discount', 'sale', x.id, x.number, x.business_date, x.branch_id, x.discount_total, NULL, NULL
    FROM sale x
    WHERE x.discount_total > 0 AND ${notVoided} AND ${inScope(p, sql`x.branch_id`, sql`x.business_date`)}
    UNION ALL
    SELECT x.created_by, 'discountAboveLimit', 'sale', x.id, x.number, x.business_date, x.branch_id, x.discount_total,
           (SELECT a.reason FROM approval a WHERE a.id = x.discount_approval_id),
           (SELECT u.full_name FROM approval a JOIN app_user u ON u.id = a.approved_by
            WHERE a.id = x.discount_approval_id)
    FROM sale x
    WHERE x.discount_approval_id IS NOT NULL AND ${notVoided}
      AND ${inScope(p, sql`x.branch_id`, sql`x.business_date`)}
    UNION ALL
    SELECT x.user_id, 'fefoOverride',
           CASE x.data->>'docType' WHEN 'SAL' THEN 'sale' WHEN 'TRF' THEN 'stock_transfer'
             WHEN 'DSP' THEN 'disposal' WHEN 'SUR' THEN 'supplier_return' ELSE x.data->>'docType' END,
           (x.data->>'docId')::uuid,
           CASE x.data->>'docType'
             WHEN 'SAL' THEN (SELECT d.number FROM sale d WHERE d.id = (x.data->>'docId')::uuid)
             WHEN 'TRF' THEN (SELECT d.number FROM stock_transfer d WHERE d.id = (x.data->>'docId')::uuid)
             WHEN 'DSP' THEN (SELECT d.number FROM disposal d WHERE d.id = (x.data->>'docId')::uuid)
             WHEN 'SUR' THEN (SELECT d.number FROM supplier_return d WHERE d.id = (x.data->>'docId')::uuid)
           END,
           ${dayOf(sql`x.occurred_at`)}, x.branch_id, NULL, x.data->>'reason', NULL
    FROM audit_event x
    WHERE x.action = 'stock.fefo_override' AND x.user_id IS NOT NULL AND x.branch_id IS NOT NULL
      AND ${inScope(p, sql`x.branch_id`, dayOf(sql`x.occurred_at`))}
    UNION ALL
    SELECT x.requested_by, 'referenceOverride', x.subject_type, x.subject_id, x.details->>'number',
           ${dayOf(sql`x.created_at`)}, x.branch_id, NULL,
           (SELECT string_agg(r, ', ') FROM jsonb_array_elements_text(x.details->'references') r),
           (SELECT u.full_name FROM app_user u WHERE u.id = x.approved_by)
    FROM approval x
    WHERE x.permission_code = 'payments.reuse_reference' AND x.subject_id IS NOT NULL
      AND ${inScope(p, sql`x.branch_id`, dayOf(sql`x.created_at`))}
    UNION ALL
    SELECT x.created_by, 'adjustmentAboveLimit', 'stock_adjustment', x.id, x.number, x.business_date, x.branch_id,
           x.value, x.reason, ${approver}
    FROM stock_adjustment x
    WHERE x.approval_id IS NOT NULL AND x.created_by IS NOT NULL
      AND ${inScope(p, sql`x.branch_id`, sql`x.business_date`)}
    UNION ALL
    SELECT x.checked_by, 'allergyOverride',
           CASE WHEN x.sale_id IS NULL THEN 'dispensing_order' ELSE 'sale' END,
           coalesce(x.sale_id, x.dispensing_order_id),
           coalesce((SELECT d.number FROM sale d WHERE d.id = x.sale_id),
                    (SELECT d.number FROM dispensing_order d WHERE d.id = x.dispensing_order_id)),
           ${dayOf(sql`x.checked_at`)}, x.branch_id, NULL, x.override_reason, NULL
    FROM allergy_check x
    WHERE x.override_reason IS NOT NULL AND ${inScope(p, sql`x.branch_id`, dayOf(sql`x.checked_at`))}
    UNION ALL
    SELECT x.created_by, 'lateEntry', 'sale', x.id, x.number, x.business_date, x.branch_id, x.total, x.paper_slip, NULL
    FROM sale x
    WHERE x.occurred_at IS NOT NULL AND ${inScope(p, sql`x.branch_id`, sql`x.business_date`)}
    UNION ALL
    SELECT x.created_by, 'batchCorrection', 'batch_correction', x.id, x.number, x.business_date, x.branch_id,
           round(x.base_quantity * l.unit_cost, 2), x.reason, NULL
    FROM batch_correction x JOIN lot l ON l.id = x.from_lot_id
    WHERE x.created_by IS NOT NULL AND ${inScope(p, sql`x.branch_id`, sql`x.business_date`)}`;
}

export interface UserFigure {
  userId: string;
  kind: ExceptionKind;
  count: number;
  /** Null where the kind has no amount. */
  amount: string | null;
}

/** Each user's count and amount of each kind. */
export async function findExceptionFigures(db: Queryable, p: ExceptionScope): Promise<UserFigure[]> {
  const rows = await sql<UserFigure>`
    SELECT f."userId", f.kind, count(*)::int AS count, sum(f.amount)::numeric(14, 2)::text AS amount
    FROM (${facts(p)}) f
    GROUP BY f."userId", f.kind`.execute(db);
  return rows.rows;
}

export interface UserSales {
  userId: string;
  username: string;
  fullName: string;
  saleCount: number;
  /** What they rang up, voided sales included. */
  sales: string;
}

/** These users and what they rang up in the period. */
export async function findUserSales(
  db: Queryable,
  p: ExceptionScope,
  userIds: readonly string[],
): Promise<UserSales[]> {
  if (userIds.length === 0) return [];
  const rows = await sql<UserSales>`
    SELECT u.id AS "userId", u.username, u.full_name AS "fullName", count(x.id)::int AS "saleCount",
           coalesce(sum(x.total), 0)::numeric(14, 2)::text AS sales
    FROM app_user u
    LEFT JOIN sale x ON x.created_by = u.id AND ${inScope(p, sql`x.branch_id`, sql`x.business_date`)}
    WHERE u.id = any(${[...userIds]}::uuid[])
    GROUP BY u.id`.execute(db);
  return rows.rows;
}

/** One user's documents of one kind, the latest first, a page at a time. */
export async function findExceptionDocuments(
  db: Queryable,
  p: ExceptionScope,
  filter: { userId: string; kind: ExceptionKind; page: number; pageSize: number },
): Promise<{ documents: ExceptionDocument[]; total: number }> {
  const rows = await sql<ExceptionDocument & { total: number }>`
    SELECT f."docType" AS type, f."docId" AS id, f.number, f.day::text AS "businessDate", b.code AS "branchCode",
           f.amount::numeric(14, 2)::text AS amount, f.note, f."approvedBy", count(*) OVER ()::int AS total
    FROM (${facts(p)}) f
    JOIN branch b ON b.id = f.branch_id
    WHERE f."userId" = ${filter.userId} AND f.kind = ${filter.kind}
    ORDER BY f.day DESC, f.number DESC NULLS LAST, f."docId"
    LIMIT ${filter.pageSize} OFFSET ${(filter.page - 1) * filter.pageSize}`.execute(db);
  return {
    documents: rows.rows.map(({ total: _total, ...doc }) => doc),
    total: rows.rows[0]?.total ?? 0,
  };
}
