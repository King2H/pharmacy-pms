import { AGEING_BUCKETS, type PayablesResponse } from '@pms/shared';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { ReportActions } from '../../components/ReportActions.js';
import type { SheetData } from '../../lib/xlsx.js';
import { useSignedIn } from '../auth/index.js';
import { birr } from './labels.js';
import { usePayables } from './queries.js';

/** The ageing as one sheet, figures as numbers, with its total row. */
function payablesSheet(t: TFunction, data: PayablesResponse): SheetData {
  return {
    name: t('payables.sheet'),
    rows: [
      [
        t('payables.supplier'),
        t('payables.code'),
        t('payables.invoices'),
        ...AGEING_BUCKETS.map((bucket) => t(`payables.buckets.${bucket}`)),
        t('payables.total'),
      ],
      ...data.suppliers.map((row) => [
        row.supplier.name,
        row.supplier.code,
        String(row.invoices),
        ...AGEING_BUCKETS.map((bucket) => row[bucket]),
        row.total,
      ]),
      [t('payables.total'), '', '', ...AGEING_BUCKETS.map((bucket) => data.totals[bucket]), data.totals.total],
    ],
    numberColumns: [2, ...AGEING_BUCKETS.map((_, i) => i + 3), AGEING_BUCKETS.length + 3],
    widths: [28, 12, 8, 14, 14, 14, 14, 14, 14],
  };
}

/** What the branch owes each supplier, by days past due (#54, FR-RPT-5); exported and printed (#140). */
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
      <div className="filters no-print" role="search" aria-label={t('payables.filters')}>
        <DateField label={t('payables.asOf')} value={asOf} onChange={setAsOf} />
      </div>
      <QueryState query={payables}>
        {(data) =>
          data.suppliers.length === 0 ? (
            <p className="muted">{t('payables.nothingOwed')}</p>
          ) : (
            <div className="table-scroll">
              <ReportActions file={`payables-${data.asOf}`} sheet={() => payablesSheet(t, data)} />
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
