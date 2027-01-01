import { CUSTOMER_PAYMENT_STATUSES, type Customer, type CustomerPaymentQuery } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import {
  Button,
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
import { useSignedIn } from '../auth/index.js';
import { CustomerPicker } from '../customers/index.js';
import { useBirr } from '../shifts/index.js';
import { methodName } from './labels.js';
import { useCustomerPayments } from './queries.js';

const PAGE_SIZE = 50;
const STATUSES = [...CUSTOMER_PAYMENT_STATUSES, 'all'] as const;

/** `/customer-payments` (#128): what credit customers paid the branch in a period, newest first. */
export function CustomerPaymentsPage() {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const birr = useBirr();
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [status, setStatus] = useState<CustomerPaymentQuery['status']>('all');
  const [page, setPage] = useState(1);
  const payments = useCustomerPayments({
    from: from ?? undefined,
    to: to ?? undefined,
    customerId: customer?.id,
    status,
    page,
    pageSize: PAGE_SIZE,
  });
  const restart =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      set(value);
      setPage(1);
    };
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('receivables.paymentsTitle')}</span>}
          actions={
            <>
              <ButtonLink variant="quiet" to="/receivables">
                {t('nav.receivables')}
              </ButtonLink>
              {permissions.includes('finance.manage') && (
                <ButtonLink variant="primary" to="/customer-payments/new">
                  {t('receivables.take')}
                </ButtonLink>
              )}
            </>
          }
        />
        <FilterBar role="search" label={t('receivables.filters')}>
          {/* Day, month, year and Today sit on one line: one column is too narrow for them. */}
          <div className="sm:col-span-2">
            <DateField label={t('receivables.from')} value={from} onChange={restart(setFrom)} />
          </div>
          <div className="sm:col-span-2">
            <DateField label={t('receivables.to')} value={to} onChange={restart(setTo)} />
          </div>
          <CustomerPicker label={t('receivables.customer')} onPick={restart(setCustomer)} />
          {customer && (
            <p className="m-0 flex flex-wrap items-center gap-2 text-body text-text">
              <span>
                {customer.name} <span className="text-text-muted">{customer.code}</span>
              </span>
              <Button onClick={() => restart(setCustomer)(null)}>{t('receivables.anyCustomer')}</Button>
            </p>
          )}
          <SelectField
            label={t('receivables.status')}
            value={status}
            onChange={(event) => restart(setStatus)(event.target.value as CustomerPaymentQuery['status'])}
          >
            {STATUSES.map((value) => (
              <option key={value} value={value}>
                {t(`receivables.statuses.${value}`)}
              </option>
            ))}
          </SelectField>
        </FilterBar>
        <QueryState query={payments}>
          {(result) =>
            result.payments.length === 0 ? (
              <EmptyState message={t('receivables.noPayments')} />
            ) : (
              <>
                <Table label={t('receivables.paymentsTitle')}>
                  <thead>
                    <tr>
                      <Th>{t('receivables.number')}</Th>
                      <Th>{t('receivables.date')}</Th>
                      <Th>{t('receivables.customer')}</Th>
                      <Th>{t('receivables.method')}</Th>
                      <Th numeric>{t('receivables.amount')}</Th>
                      <Th numeric>{t('receivables.onAccount')}</Th>
                      <Th>{t('receivables.status')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.payments.map((payment) => (
                      <tr key={payment.id}>
                        <Td>
                          <Link to={`/customer-payments/${payment.id}`} className={textLink}>
                            {payment.number}
                          </Link>
                        </Td>
                        <Td>
                          <DateText value={payment.paymentDate} />
                        </Td>
                        <Td>
                          {payment.customer.name} <span className="text-text-muted">{payment.customer.code}</span>
                        </Td>
                        <Td>
                          {methodName(payment.method, i18n.language)}
                          {payment.reference && ` · ${payment.reference}`}
                        </Td>
                        <Td numeric>{birr(payment.amount)}</Td>
                        <Td numeric>{birr(payment.unallocated)}</Td>
                        <Td>{t(`receivables.statuses.${payment.status}`)}</Td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <TotalRow>
                      <Th scope="row" colSpan={4}>
                        {t('receivables.totalPosted')}
                      </Th>
                      <Td numeric>
                        <strong className="font-semibold">{birr(result.totalAmount)}</strong>
                      </Td>
                      <Td colSpan={2} />
                    </TotalRow>
                  </tfoot>
                </Table>
                <div className="flex flex-wrap items-center gap-2">
                  {page > 1 && <Button onClick={() => setPage(page - 1)}>{t('receivables.previous')}</Button>}
                  <span className="text-body text-text-muted">
                    {t('receivables.showing', { shown: result.payments.length, total: result.total })}
                  </span>
                  {page * PAGE_SIZE < result.total && (
                    <Button onClick={() => setPage(page + 1)}>{t('receivables.next')}</Button>
                  )}
                </div>
              </>
            )
          }
        </QueryState>
      </section>
    </PageContainer>
  );
}
