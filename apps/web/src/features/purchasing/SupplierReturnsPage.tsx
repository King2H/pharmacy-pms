import { Money, type SupplierReturnQuery } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { useSignedIn } from '../auth/index.js';
import { useSupplierReturns } from './queries.js';

const QUERY: Partial<SupplierReturnQuery> = { page: 1, pageSize: 50 };

/** The branch's returns to suppliers (#68), newest first; money only for those who see costs. */
export function SupplierReturnsPage() {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const returns = useSupplierReturns(QUERY);
  const language = i18n.language === 'am' ? 'am' : 'en';
  const money = (value: string | null) => (value === null ? '—' : Money.of(value).format(language));
  return (
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('supplierReturns.title')}</h1>
        {permissions.includes('purchasing.manage') && (
          <Link className="button primary" to="/supplier-returns/new">
            {t('supplierReturns.add')}
          </Link>
        )}
      </div>
      <p className="muted">{t('supplierReturns.explain')}</p>
      <QueryState query={returns}>
        {({ returns: list, total }) =>
          list.length === 0 ? (
            <p className="muted">{t('supplierReturns.none')}</p>
          ) : (
            <>
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('supplierReturns.number')}</th>
                    <th scope="col">{t('supplierReturns.date')}</th>
                    <th scope="col">{t('supplierReturns.supplier')}</th>
                    <th scope="col">{t('supplierReturns.reason')}</th>
                    <th scope="col" className="number">
                      {t('supplierReturns.baseUnits')}
                    </th>
                    <th scope="col" className="number">
                      {t('supplierReturns.creditDue')}
                    </th>
                    <th scope="col" className="number">
                      {t('supplierReturns.credited')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <Link to={`/supplier-returns/${row.id}`}>{row.number}</Link>
                      </td>
                      <td>
                        <DateText value={row.businessDate} />
                      </td>
                      <td>{row.supplier.name}</td>
                      <td>{t(`supplierReturns.reasons.${row.reason}`)}</td>
                      <td className="number">{row.quantity}</td>
                      <td className="number">{money(row.creditDue)}</td>
                      <td className="number">{money(row.credited)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {total > list.length && (
                <p className="muted">{t('supplierReturns.showing', { shown: list.length, total })}</p>
              )}
            </>
          )
        }
      </QueryState>
    </section>
  );
}
