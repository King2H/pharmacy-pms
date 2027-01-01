import { Money, type CustomerStatementQuery } from '@pms/shared';
import { ArrowLeft } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Link, useParams, useSearchParams } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { FilterBar, PageContainer, PageHeader, Table, Td, Th, TotalRow } from '../../components/ui/index.js';
import { textLink } from '../../components/ui/styles.js';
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
    <PageContainer>
      <section aria-labelledby="page-title">
        {/* The way back, and the payment this statement may lead to, in one line above the title. */}
        <p className="mt-0 mb-2 flex flex-wrap items-center gap-x-1 text-body">
          <Link to="/customers" className={`inline-flex min-h-control items-center gap-1 ${textLink}`}>
            <ArrowLeft aria-hidden="true" size={18} />
            <span>{t('statement.back')}</span>
          </Link>
          {permissions.includes('finance.manage') && (
            <>
              {' · '}
              <Link to={`/customer-payments/new?customer=${id}`} className={textLink}>
                {t('statement.takePayment')}
              </Link>
            </>
          )}
        </p>
        <PageHeader
          title={
            <span id="page-title">
              {statement.data
                ? t('statement.titleOf', { name: statement.data.customer.name, code: statement.data.customer.code })
                : t('statement.title')}
            </span>
          }
        />
        <FilterBar role="search" label={t('statement.period')}>
          {/* Day, month, year and Today sit on one line: one column is too narrow for them. */}
          <div className="sm:col-span-2">
            <DateField label={t('statement.from')} value={from} onChange={(value) => setDate('from', value)} />
          </div>
          <div className="sm:col-span-2">
            <DateField label={t('statement.to')} value={to} onChange={(value) => setDate('to', value)} />
          </div>
        </FilterBar>
        <QueryState query={statement}>
          {(data) => (
            <>
              <p className="mt-0 mb-4 text-body text-text-muted">
                {t('statement.limit', { limit: money(data.customer.creditLimit) })}
              </p>
              <Table>
                <caption className="px-4 pt-4 pb-2 text-left text-section font-semibold text-text">
                  <DateText value={data.from} /> – <DateText value={data.to} />
                </caption>
                <thead>
                  <tr>
                    <Th>{t('statement.date')}</Th>
                    <Th>{t('statement.entry')}</Th>
                    <Th>{t('statement.number')}</Th>
                    <Th>{t('statement.sale')}</Th>
                    <Th numeric>{t('statement.amount')}</Th>
                    <Th numeric>{t('statement.balance')}</Th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <Th scope="row" colSpan={5}>
                      {t('statement.opening')}
                    </Th>
                    <Td numeric>{money(data.opening)}</Td>
                  </tr>
                  {data.entries.length === 0 ? (
                    <tr>
                      <Td colSpan={6}>
                        <span className="text-text-muted">{t('statement.none')}</span>
                      </Td>
                    </tr>
                  ) : (
                    data.entries.map((entry) => (
                      <tr key={`${entry.type}-${entry.documentId}`}>
                        <Td>
                          <DateText value={entry.businessDate} />
                        </Td>
                        <Td>{t(`statement.types.${entry.type}`)}</Td>
                        <Td>
                          {entry.type === 'payment' || entry.type === 'payment_void' ? (
                            <Link to={`/customer-payments/${entry.documentId}`} className={textLink}>
                              <code>{entry.number}</code>
                            </Link>
                          ) : (
                            <code>{entry.number}</code>
                          )}
                        </Td>
                        <Td>
                          {entry.saleNumber === null || entry.saleNumber === entry.number ? (
                            ''
                          ) : (
                            <code>{entry.saleNumber}</code>
                          )}
                        </Td>
                        <Td numeric>{money(entry.amount)}</Td>
                        <Td numeric>{money(entry.balance)}</Td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot>
                  <TotalRow>
                    <Th scope="row" colSpan={5}>
                      {t('statement.closing')}
                    </Th>
                    <Td numeric>
                      <strong className="font-semibold">{money(data.closing)}</strong>
                    </Td>
                  </TotalRow>
                </tfoot>
              </Table>
            </>
          )}
        </QueryState>
      </section>
    </PageContainer>
  );
}
