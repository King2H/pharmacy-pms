import type { Alert, AlertData, AlertQuery, AlertSeverity } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

export interface NewAlert {
  branchId: string;
  severity: AlertSeverity;
  businessDate: string;
  data: AlertData;
}

/** Inserts an alert unless the branch already has one of this kind for that business date. Its id, if new. */
export async function insertAlert(db: Queryable, alert: NewAlert): Promise<string | undefined> {
  const { kind, ...data } = alert.data;
  const row = await db
    .insertInto('alert')
    .values({
      branch_id: alert.branchId,
      kind,
      severity: alert.severity,
      business_date: alert.businessDate,
      data: JSON.stringify(data),
    })
    .onConflict((conflict) => conflict.constraint('alert_once_a_day').doNothing())
    .returning('id')
    .executeTakeFirst();
  return row?.id;
}

const alertColumns = sql<Alert>`jsonb_build_object(
  'id', a.id, 'severity', a.severity, 'businessDate', a.business_date::text,
  'createdAt', to_char(a.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'data', a.data || jsonb_build_object('kind', a.kind),
  'acknowledgedAt', to_char(a.acknowledged_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'acknowledgedBy', u.full_name)`;

/** A branch's alerts, newest first, and how many of them are open. */
export async function findAlerts(
  db: Queryable,
  branchId: string,
  query: AlertQuery,
): Promise<{ alerts: Alert[]; open: number }> {
  const [rows, open] = await Promise.all([
    sql<{ alert: Alert }>`SELECT ${alertColumns} AS alert FROM alert a
      LEFT JOIN app_user u ON u.id = a.acknowledged_by
      WHERE a.branch_id = ${branchId} AND (${query.status} = 'all' OR a.acknowledged_at IS NULL)
      ORDER BY a.created_at DESC, a.id DESC LIMIT ${query.limit}`.execute(db),
    sql<{ open: number }>`SELECT count(*)::int AS open FROM alert
      WHERE branch_id = ${branchId} AND acknowledged_at IS NULL`.execute(db),
  ]);
  return { alerts: rows.rows.map((row) => row.alert), open: open.rows[0]?.open ?? 0 };
}

export async function findAlert(db: Queryable, branchId: string, alertId: string): Promise<Alert | undefined> {
  const rows = await sql<{ alert: Alert }>`SELECT ${alertColumns} AS alert FROM alert a
    LEFT JOIN app_user u ON u.id = a.acknowledged_by
    WHERE a.id = ${alertId} AND a.branch_id = ${branchId}`.execute(db);
  return rows.rows[0]?.alert;
}

/** Marks an open alert acknowledged; false when it already was (or is not the branch's). */
export async function acknowledge(db: Queryable, branchId: string, alertId: string, userId: string): Promise<boolean> {
  const result = await db
    .updateTable('alert')
    .set({ acknowledged_by: userId, acknowledged_at: sql`now()` })
    .where('id', '=', alertId)
    .where('branch_id', '=', branchId)
    .where('acknowledged_at', 'is', null)
    .executeTakeFirst();
  return result.numUpdatedRows > 0n;
}
