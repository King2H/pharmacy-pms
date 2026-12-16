import { AGEING_BUCKETS } from '@pms/shared';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { useSignedIn } from '../auth/index.js';
import { useBirr } from '../shifts/index.js';
import { useReceivables } from './queries.js';

/** Results follow the typing after this pause. */
const TYPING_PAUSE_MS = 250;

/**
 * `/receivables` (#128, FR-RPT-5): what each credit customer owes today, by days past each sale's due date (its date
 * plus the customer's payment terms). What a customer paid and has not yet allocated is taken off their balance.
 */
export function ReceivablesPage() {
  const { t } = useTranslation();
  const { permissions } = useSignedIn();
  const birr = useBirr();
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  const report = useReceivables(search ? { search } : {});
  const finance = permissions.includes('finance.manage');
  return (
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('receivables.title')}</h1>
        <span>
          <Link to="/customer-payments">{t('nav.customerPayments')}</Link>{' '}
          {finance && (
            <Link className="button primary" to="/customer-payments/new">
              {t('receivables.take')}
            </Link>
          )}
        </span>
      </div>
      <div className="filters" role="search" aria-label={t('receivables.filters')}>
        <div className="field">
          <label htmlFor="receivables-search">{t('receivables.search')}</label>
          <input
            id="receivables-search"
            type="search"
            autoComplete="off"
            value={typed}
            aria-describedby="receivables-search-hint"
            onChange={(event) => setTyped(event.target.value)}
          />
          <p id="receivables-search-hint" className="field-hint">
            {t('receivables.searchHint')}
          </p>
        </div>
      </div>
      <QueryState query={report}>
        {(data) =>
          data.customers.length === 0 ? (
            <p className="muted">{t('receivables.nothingOwedByAnyone')}</p>
          ) : (
            <div className="table-scroll">
              <table aria-describedby="receivables-note">
                <caption>
                  {t('receivables.ageingOn')} <DateText value={data.asOf} />
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{t('receivables.customer')}</th>
                    <th scope="col">{t('receivables.terms')}</th>
                    {AGEING_BUCKETS.map((bucket) => (
                      <th scope="col" className="number" key={bucket}>
                        {t(`receivables.buckets.${bucket}`)}
                      </th>
                    ))}
                    <th scope="col" className="number">
                      {t('receivables.onAccount')}
                    </th>
                    <th scope="col" className="number">
                      {t('receivables.balance')}
                    </th>
                    {finance && <th scope="col" />}
                  </tr>
                </thead>
                <tbody>
                  {data.customers.map((row) => (
                    <tr key={row.customer.id}>
                      <th scope="row">
                        <Link to={`/customers/${row.customer.id}/statement`}>{row.customer.name}</Link>{' '}
                        <span className="muted">{row.customer.code}</span>
                      </th>
                      <td>{t('receivables.termsDays', { count: row.customer.paymentTermsDays })}</td>
                      {AGEING_BUCKETS.map((bucket) => (
                        <td className="number" key={bucket}>
                          {birr(row.buckets[bucket])}
                        </td>
                      ))}
                      <td className="number">{birr(row.onAccount)}</td>
                      <td className="number">
                        <strong>{birr(row.balance)}</strong>
                      </td>
                      {finance && (
                        <td>
                          <Link to={`/customer-payments/new?customer=${row.customer.id}`}>
                            {t('receivables.takeShort')}
                          </Link>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row" colSpan={2}>
                      {t('receivables.total')}
                    </th>
                    {AGEING_BUCKETS.map((bucket) => (
                      <td className="number" key={bucket}>
                        {birr(data.totals.buckets[bucket])}
                      </td>
                    ))}
                    <td className="number">{birr(data.totals.onAccount)}</td>
                    <td className="number">
                      <strong>{birr(data.totals.balance)}</strong>
                    </td>
                    {finance && <td />}
                  </tr>
                </tfoot>
              </table>
              <p id="receivables-note" className="muted">
                {t('receivables.ageingNote')}
              </p>
            </div>
          )
        }
      </QueryState>
    </section>
  );
}
