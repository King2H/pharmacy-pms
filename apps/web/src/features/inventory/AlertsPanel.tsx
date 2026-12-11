import type { Alert } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { useAcknowledgeAlert, useAlerts } from './queries.js';

function AlertText({ alert }: { alert: Alert }) {
  const { t } = useTranslation();
  const { data } = alert;
  if (data.kind === 'expired_quarantined') {
    return (
      <>
        {t('alerts.expiredQuarantined', { count: data.lots, quantity: data.quantity, number: data.number })}{' '}
        <Link to="/expiry#expired">{t('alerts.reviewExpired')}</Link>
      </>
    );
  }
  return (
    <>
      {t('alerts.nearExpiry', { count: data.lots, quantity: data.quantity, days: data.days })}{' '}
      <Link to="/expiry">{t('alerts.reviewNear')}</Link>
    </>
  );
}

/** The branch's open alerts (#67), for the home page; those who act on stock acknowledge them. */
export function AlertsPanel() {
  const { t } = useTranslation();
  const { permissions } = useSignedIn();
  const alerts = useAlerts({ status: 'open' });
  const acknowledge = useAcknowledgeAlert();
  const canAct = permissions.includes('inventory.adjust') || permissions.includes('batches.block');
  if (!alerts.data || alerts.data.alerts.length === 0) return null;
  return (
    <section aria-labelledby="alerts-title" className="alerts-panel">
      <h2 id="alerts-title">{t('alerts.title', { count: alerts.data.open })}</h2>
      {acknowledge.error && <p role="alert">{errorMessage(t, acknowledge.error)}</p>}
      <ul>
        {alerts.data.alerts.map((alert) => (
          <li key={alert.id} className={`alert-item ${alert.severity}`}>
            <span className="muted nowrap">
              <DateText value={alert.businessDate} />
            </span>
            <span className="alert-text">
              <AlertText alert={alert} />
            </span>
            {canAct && (
              <button type="button" disabled={acknowledge.isPending} onClick={() => acknowledge.mutate(alert.id)}>
                {t('alerts.acknowledge')}
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
