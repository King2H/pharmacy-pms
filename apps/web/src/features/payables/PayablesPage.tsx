import { AGEING_BUCKETS, type PayablesResponse } from '@pms/shared';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { ReportActions } from '../../components/ReportActions.js';
import { ReportNote } from '../../components/ReportNote.js';
import {
  ButtonLink,
  EmptyState,
  FilterBar,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Th,
  TotalRow,
} from '../../components/ui/index.js';
import { textLink } from '../../components/ui/styles.js';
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('payables.title')}</span>}
          actions={
            <>
              <ButtonLink to="/payables/payments">{t('payables.payments')}</ButtonLink>
              {permissions.includes('finance.manage') && (
                <ButtonLink to="/payables/payments/new" variant="primary">
                  {t('payables.pay')}
                </ButtonLink>
              )}
            </>
          }
        />
        <FilterBar role="search" label={t('payables.filters')}>
          {/* Day, month, year and Today sit on one line: one column is too narrow for them. */}
          <div className="sm:col-span-2">
            <DateField label={t('payables.asOf')} value={asOf} onChange={setAsOf} />
          </div>
        </FilterBar>
        <QueryState query={payables}>
          {(data) =>
            data.suppliers.length === 0 ? (
              <EmptyState message={t('payables.nothingOwed')} />
            ) : (
              <>
                <ReportActions file={`payables-${data.asOf}`} sheet={() => payablesSheet(t, data)} />
                <Table
                  describedBy="ageing-note"
                  caption={
                    <>
                      {t('payables.ageingOn')} <DateText value={data.asOf} />
                    </>
                  }
                >
                  <thead>
                    <tr>
                      <Th>{t('payables.supplier')}</Th>
                      <Th numeric>{t('payables.invoices')}</Th>
                      {AGEING_BUCKETS.map((bucket) => (
                        <Th numeric key={bucket}>
                          {t(`payables.buckets.${bucket}`)}
                        </Th>
                      ))}
                      <Th numeric>{t('payables.total')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.suppliers.map((row) => (
                      <tr key={row.supplier.id}>
                        <Th scope="row">
                          <Link to={`/payables/suppliers/${row.supplier.id}`} className={textLink}>
                            {row.supplier.name}
                          </Link>
                        </Th>
                        <Td numeric>{row.invoices}</Td>
                        {AGEING_BUCKETS.map((bucket) => (
                          <Td numeric key={bucket}>
                            {birr(row[bucket], i18n.language)}
                          </Td>
                        ))}
                        <Td numeric>
                          <strong className="font-semibold">{birr(row.total, i18n.language)}</strong>
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <TotalRow>
                      <Th scope="row">{t('payables.total')}</Th>
                      <Td />
                      {AGEING_BUCKETS.map((bucket) => (
                        <Td numeric key={bucket}>
                          {birr(data.totals[bucket], i18n.language)}
                        </Td>
                      ))}
                      <Td numeric>{birr(data.totals.total, i18n.language)}</Td>
                    </TotalRow>
                  </tfoot>
                </Table>
                <ReportNote id="ageing-note">{t('payables.ageingNote')}</ReportNote>
              </>
            )
          }
        </QueryState>
      </section>
    </PageContainer>
  );
}
