import type { Alert, AlertListResponse, AlertQuery } from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { NotFoundError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { acknowledge, findAlert, findAlerts, insertAlert, type NewAlert } from './alerts.repository.js';

/**
 * Raises an alert inside the caller's transaction: at most one of a kind per branch and business date, so a job
 * that runs again the same day raises nothing new. Its id, if it raised one.
 */
export async function raiseAlert(tx: Queryable, alert: NewAlert): Promise<string | undefined> {
  return insertAlert(tx, alert);
}

/** Use case: the signed-in branch's alerts. */
export async function listAlerts(db: Queryable, branchId: string, query: AlertQuery): Promise<AlertListResponse> {
  return findAlerts(db, branchId, query);
}

/** Use case: someone has seen to an alert. Acknowledging one again changes nothing. */
export async function acknowledgeAlert(
  db: Queryable,
  actor: AuditActor & { userId: string },
  branchId: string,
  alertId: string,
): Promise<Alert> {
  return withTransaction(db, async (tx) => {
    const alert = await findAlert(tx, branchId, alertId);
    if (!alert) throw new NotFoundError('No such alert', { id: alertId });
    if (await acknowledge(tx, branchId, alertId, actor.userId)) {
      await recordAuditEvent(tx, {
        actor,
        action: 'alert.acknowledged',
        entityId: alertId,
        data: { kind: alert.data.kind, businessDate: alert.businessDate },
      });
    }
    return (await findAlert(tx, branchId, alertId)) as Alert;
  });
}
