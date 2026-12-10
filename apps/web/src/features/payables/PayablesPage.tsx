import { AGEING_BUCKETS } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { useSignedIn } from '../auth/index.js';
import { birr } from './labels.js';
import { usePayables } from './queries.js';

/** What the branch owes each supplier, by days past due (#54, FR-RPT-5). */
export function PayablesPage() {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const [asOf, setAsOf] = useState<string | null>(null);
  const payables = usePayables(asOf ? { asOf } : {});
  return (
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('payables.title')}</h1>
        <div>
          <Link className="button" to="/payables/payments">
            {t('payables.payments')}
          </Link>{' '}
          {permissions.includes('finance.manage') && (
            <Link className="button primary" to="/payables/payments/new">
              {t('payables.pay')}
            </Link>
          )}
        </div>
      </div>
      <div className="filters" role="search" aria-label={t('payables.filters')}>
        <DateField label={t('payables.asOf')} value={asOf} onChange={setAsOf} />
      </div>
      <QueryState query={payables}>
        {(data) =>
          data.suppliers.length === 0 ? (
            <p className="muted">{t('payables.nothingOwed')}</p>
          ) : (
            <div className="table-scroll">
              <table aria-describedby="ageing-note">
                <caption>
                  {t('payables.ageingOn')} <DateText value={data.asOf} />
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{t('payables.supplier')}</th>
                    <th scope="col">{t('payables.invoices')}</th>
                    {AGEING_BUCKETS.map((bucket) => (
                      <th scope="col" key={bucket}>
                        {t(`payables.buckets.${bucket}`)}
                      </th>
                    ))}
                    <th scope="col">{t('payables.total')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.suppliers.map((row) => (
                    <tr key={row.supplier.id}>
                      <th scope="row">
                        <Link to={`/payables/suppliers/${row.supplier.id}`}>{row.supplier.name}</Link>
                      </th>
                      <td>{row.invoices}</td>
                      {AGEING_BUCKETS.map((bucket) => (
                        <td key={bucket}>{birr(row[bucket], i18n.language)}</td>
                      ))}
                      <td>
                        <strong>{birr(row.total, i18n.language)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row">{t('payables.total')}</th>
                    <td />
                    {AGEING_BUCKETS.map((bucket) => (
                      <td key={bucket}>{birr(data.totals[bucket], i18n.language)}</td>
                    ))}
                    <td>
                      <strong>{birr(data.totals.total, i18n.language)}</strong>
                    </td>
                  </tr>
                </tfoot>
              </table>
              <p id="ageing-note" className="muted">
                {t('payables.ageingNote')}
              </p>
            </div>
          )
        }
      </QueryState>
    </section>
  );
}
