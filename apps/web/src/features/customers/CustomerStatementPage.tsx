import { Money, type CustomerStatementQuery } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link, useParams, useSearchParams } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { useSignedIn } from '../auth/index.js';
import { useCustomerStatement } from './queries.js';

/**
 * `/customers/:id/statement`: what a credit customer bought on credit, gave back and paid over a period, with the
 * running balance (#93, #128). The balance is worked out from the sales, voids and returns each time, never stored (ADR-0016).
 * The period is in the address, so a statement can be bookmarked or sent.
 */
export function CustomerStatementPage() {
  const { id = '' } = useParams();
  const { t, i18n } = useTranslation();
  const [params, setParams] = useSearchParams();
  const from = params.get('from');
  const to = params.get('to');
  const query: CustomerStatementQuery = { ...(from ? { from } : {}), ...(to ? { to } : {}) };
  const statement = useCustomerStatement(id, query);
  const { permissions } = useSignedIn();
  const language = i18n.language === 'am' ? 'am' : 'en';
  const money = (amount: string) => Money.of(amount).format(language);
  const setDate = (key: 'from' | 'to', value: string | null) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to="/customers">{t('statement.back')}</Link>
        {permissions.includes('finance.manage') && (
          <>
            {' · '}
            <Link to={`/customer-payments/new?customer=${id}`}>{t('statement.takePayment')}</Link>
          </>
        )}
      </p>
      <h1 id="page-title">
        {statement.data
          ? t('statement.titleOf', { name: statement.data.customer.name, code: statement.data.customer.code })
          : t('statement.title')}
      </h1>
      <div className="filters" role="search" aria-label={t('statement.period')}>
        <DateField label={t('statement.from')} value={from} onChange={(value) => setDate('from', value)} />
        <DateField label={t('statement.to')} value={to} onChange={(value) => setDate('to', value)} />
      </div>
      <QueryState query={statement}>
        {(data) => (
          <>
            <p className="muted">{t('statement.limit', { limit: money(data.customer.creditLimit) })}</p>
            <div className="table-scroll">
              <table>
                <caption>
                  <DateText value={data.from} /> – <DateText value={data.to} />
                </caption>
                <thead>
                  <tr>
                    <th scope="col">{t('statement.date')}</th>
                    <th scope="col">{t('statement.entry')}</th>
                    <th scope="col">{t('statement.number')}</th>
                    <th scope="col">{t('statement.sale')}</th>
                    <th scope="col" className="number">
                      {t('statement.amount')}
                    </th>
                    <th scope="col" className="number">
                      {t('statement.balance')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row" colSpan={5}>
                      {t('statement.opening')}
                    </th>
                    <td className="number">{money(data.opening)}</td>
                  </tr>
                  {data.entries.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="muted">
                        {t('statement.none')}
                      </td>
                    </tr>
                  ) : (
                    data.entries.map((entry) => (
                      <tr key={`${entry.type}-${entry.documentId}`}>
                        <td>
                          <DateText value={entry.businessDate} />
                        </td>
                        <td>{t(`statement.types.${entry.type}`)}</td>
                        <td>
                          {entry.type === 'payment' || entry.type === 'payment_void' ? (
                            <Link to={`/customer-payments/${entry.documentId}`}>
                              <code>{entry.number}</code>
                            </Link>
                          ) : (
                            <code>{entry.number}</code>
                          )}
                        </td>
                        <td>
                          {entry.saleNumber === null || entry.saleNumber === entry.number ? (
                            ''
                          ) : (
                            <code>{entry.saleNumber}</code>
                          )}
                        </td>
                        <td className="number">{money(entry.amount)}</td>
                        <td className="number">{money(entry.balance)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot>
                  <tr>
                    <th scope="row" colSpan={5}>
                      {t('statement.closing')}
                    </th>
                    <td className="number">
                      <strong>{money(data.closing)}</strong>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </>
        )}
      </QueryState>
    </section>
  );
}
