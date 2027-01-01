import type { Alert } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { useAcknowledgeAlert, useAlerts } from './queries.js';
import { Button } from '../../components/ui/index.js';
import { alertEdge, alertItem, formAlert, sectionHeading, textLink } from '../../components/ui/styles.js';

function AlertText({ alert, canOrder }: { alert: Alert; canOrder: boolean }) {
  const { t } = useTranslation();
  const { data } = alert;
  if (data.kind === 'expired_quarantined') {
    return (
      <>
        {t('alerts.expiredQuarantined', { count: data.lots, quantity: data.quantity, number: data.number })}{' '}
        <Link to="/expiry#expired" className={textLink}>
          {t('alerts.reviewExpired')}
        </Link>
      </>
    );
  }
  if (data.kind === 'low_stock') {
    return (
      <>
        {t('alerts.lowStock', { count: data.newlyLow, total: data.products })}{' '}
        {canOrder && (
          <Link to="/purchase-orders/new" className={textLink}>
            {t('alerts.reorder')}
          </Link>
        )}
      </>
    );
  }
  return (
    <>
      {t('alerts.nearExpiry', { count: data.lots, quantity: data.quantity, days: data.days })}{' '}
      <Link to="/expiry" className={textLink}>
        {t('alerts.reviewNear')}
      </Link>
    </>
  );
}

/** The branch's open alerts (#67, #83), for the home page; those who act on stock acknowledge them. */
export function AlertsPanel() {
  const { t } = useTranslation();
  const { permissions } = useSignedIn();
  const alerts = useAlerts({ status: 'open' });
  const acknowledge = useAcknowledgeAlert();
  const canAct = (['inventory.adjust', 'batches.block', 'purchasing.manage'] as const).some((p) =>
    permissions.includes(p),
  );
  if (!alerts.data || alerts.data.alerts.length === 0) return null;
  return (
    <section aria-labelledby="alerts-title" className="mb-6">
      <h2 id="alerts-title" className={sectionHeading}>
        {t('alerts.title', { count: alerts.data.open })}
      </h2>
      {acknowledge.error && (
        <p role="alert" className={formAlert}>
          {errorMessage(t, acknowledge.error)}
        </p>
      )}
      <ul className="m-0 list-none p-0">
        {alerts.data.alerts.map((alert) => (
          <li key={alert.id} className={`${alertItem} ${alertEdge[alert.severity]}`}>
            <span className="whitespace-nowrap text-text-muted">
              <DateText value={alert.businessDate} />
            </span>
            <span className="flex-1">
              <AlertText alert={alert} canOrder={permissions.includes('purchasing.manage')} />
            </span>
            {canAct && (
              <Button disabled={acknowledge.isPending} onClick={() => acknowledge.mutate(alert.id)}>
                {t('alerts.acknowledge')}
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
