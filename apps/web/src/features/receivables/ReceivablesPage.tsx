import { AGEING_BUCKETS, type ReceivablesReport } from '@pms/shared';
import type { TFunction } from 'i18next';
import { useEffect, useState } from 'react';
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
  Input,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Th,
  TotalRow,
} from '../../components/ui/index.js';
import { fieldHint, fieldStack, textLink } from '../../components/ui/styles.js';
import type { SheetData } from '../../lib/xlsx.js';
import { useSignedIn } from '../auth/index.js';
import { useBirr } from '../shifts/index.js';
import { useReceivables } from './queries.js';

/** Results follow the typing after this pause. */
const TYPING_PAUSE_MS = 250;

/** The ageing as one sheet, figures as numbers, with its total row. */
function receivablesSheet(t: TFunction, data: ReceivablesReport): SheetData {
  return {
    name: t('receivables.sheet'),
    rows: [
      [
        t('receivables.customer'),
        t('receivables.code'),
        t('receivables.terms'),
        ...AGEING_BUCKETS.map((bucket) => t(`receivables.buckets.${bucket}`)),
        t('receivables.onAccount'),
        t('receivables.balance'),
      ],
      ...data.customers.map((row) => [
        row.customer.name,
        row.customer.code,
        String(row.customer.paymentTermsDays),
        ...AGEING_BUCKETS.map((bucket) => row.buckets[bucket]),
        row.onAccount,
        row.balance,
      ]),
      [
        t('receivables.total'),
        '',
        '',
        ...AGEING_BUCKETS.map((bucket) => data.totals.buckets[bucket]),
        data.totals.onAccount,
        data.totals.balance,
      ],
    ],
    numberColumns: [2, ...AGEING_BUCKETS.map((_, i) => i + 3), AGEING_BUCKETS.length + 3, AGEING_BUCKETS.length + 4],
    widths: [28, 12, 8, 14, 14, 14, 14, 14, 14, 14],
  };
}

/**
 * `/receivables` (#128, FR-RPT-5): what each credit customer owes today, by days past each sale's due date (its date
 * plus the customer's payment terms). What a customer paid and has not yet allocated is taken off their balance.
 * Aged on another day when one is chosen (#140), as the payables ageing is.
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
  const [asOf, setAsOf] = useState<string | null>(null);
  const report = useReceivables({ ...(search ? { search } : {}), ...(asOf ? { asOf } : {}) });
  const finance = permissions.includes('finance.manage');
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('receivables.title')}</span>}
          actions={
            <>
              <Link to="/customer-payments" className={`text-body ${textLink}`}>
                {t('nav.customerPayments')}
              </Link>
              {finance && (
                <ButtonLink to="/customer-payments/new" variant="primary">
                  {t('receivables.take')}
                </ButtonLink>
              )}
            </>
          }
        />
        <FilterBar role="search" label={t('receivables.filters')}>
          {/* Day, month, year and Today sit on one line: one column is too narrow for them. */}
          <div className="sm:col-span-2">
            <DateField label={t('receivables.asOf')} value={asOf} onChange={setAsOf} />
          </div>
          <div className={fieldStack}>
            <label htmlFor="receivables-search" className="text-small font-medium text-text">
              {t('receivables.search')}
            </label>
            <Input
              id="receivables-search"
              type="search"
              autoComplete="off"
              value={typed}
              aria-describedby="receivables-search-hint"
              onChange={(event) => setTyped(event.target.value)}
            />
            <p id="receivables-search-hint" className={fieldHint}>
              {t('receivables.searchHint')}
            </p>
          </div>
        </FilterBar>
        <QueryState query={report}>
          {(data) =>
            data.customers.length === 0 ? (
              <EmptyState message={t('receivables.nothingOwedByAnyone')} />
            ) : (
              <>
                <ReportActions file={`receivables-${data.asOf}`} sheet={() => receivablesSheet(t, data)} />
                <Table
                  describedBy="receivables-note"
                  caption={
                    <>
                      {t('receivables.ageingOn')} <DateText value={data.asOf} />
                    </>
                  }
                >
                  <thead>
                    <tr>
                      <Th>{t('receivables.customer')}</Th>
                      <Th>{t('receivables.terms')}</Th>
                      {AGEING_BUCKETS.map((bucket) => (
                        <Th numeric key={bucket}>
                          {t(`receivables.buckets.${bucket}`)}
                        </Th>
                      ))}
                      <Th numeric>{t('receivables.onAccount')}</Th>
                      <Th numeric>{t('receivables.balance')}</Th>
                      {finance && <Th />}
                    </tr>
                  </thead>
                  <tbody>
                    {data.customers.map((row) => (
                      <tr key={row.customer.id}>
                        <Th scope="row">
                          <Link to={`/customers/${row.customer.id}/statement`} className={textLink}>
                            {row.customer.name}
                          </Link>{' '}
                          <span className="text-small font-normal text-text-muted">{row.customer.code}</span>
                        </Th>
                        <Td>{t('receivables.termsDays', { count: row.customer.paymentTermsDays })}</Td>
                        {AGEING_BUCKETS.map((bucket) => (
                          <Td numeric key={bucket}>
                            {birr(row.buckets[bucket])}
                          </Td>
                        ))}
                        <Td numeric>{birr(row.onAccount)}</Td>
                        <Td numeric>
                          <strong className="font-semibold">{birr(row.balance)}</strong>
                        </Td>
                        {finance && (
                          <Td>
                            <Link to={`/customer-payments/new?customer=${row.customer.id}`} className={textLink}>
                              {t('receivables.takeShort')}
                            </Link>
                          </Td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <TotalRow>
                      <Th scope="row" colSpan={2}>
                        {t('receivables.total')}
                      </Th>
                      {AGEING_BUCKETS.map((bucket) => (
                        <Td numeric key={bucket}>
                          {birr(data.totals.buckets[bucket])}
                        </Td>
                      ))}
                      <Td numeric>{birr(data.totals.onAccount)}</Td>
                      <Td numeric>{birr(data.totals.balance)}</Td>
                      {finance && <Td />}
                    </TotalRow>
                  </tfoot>
                </Table>
                <ReportNote id="receivables-note">{t('receivables.ageingNote')}</ReportNote>
              </>
            )
          }
        </QueryState>
      </section>
    </PageContainer>
  );
}
