import { CUSTOMER_PAYMENT_STATUSES, type Customer, type CustomerPaymentQuery } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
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
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('receivables.paymentsTitle')}</h1>
        <span>
          <Link to="/receivables">{t('nav.receivables')}</Link>{' '}
          {permissions.includes('finance.manage') && (
            <Link className="button primary" to="/customer-payments/new">
              {t('receivables.take')}
            </Link>
          )}
        </span>
      </div>
      <div className="filters" role="search" aria-label={t('receivables.filters')}>
        <DateField label={t('receivables.from')} value={from} onChange={restart(setFrom)} />
        <DateField label={t('receivables.to')} value={to} onChange={restart(setTo)} />
        <CustomerPicker label={t('receivables.customer')} onPick={restart(setCustomer)} />
        {customer && (
          <p>
            {customer.name} <span className="muted">{customer.code}</span>{' '}
            <button type="button" onClick={() => restart(setCustomer)(null)}>
              {t('receivables.anyCustomer')}
            </button>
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
      </div>
      <QueryState query={payments}>
        {(result) =>
          result.payments.length === 0 ? (
            <p className="muted">{t('receivables.noPayments')}</p>
          ) : (
            <>
              <div className="table-scroll">
                <table aria-label={t('receivables.paymentsTitle')}>
                  <thead>
                    <tr>
                      <th scope="col">{t('receivables.number')}</th>
                      <th scope="col">{t('receivables.date')}</th>
                      <th scope="col">{t('receivables.customer')}</th>
                      <th scope="col">{t('receivables.method')}</th>
                      <th scope="col" className="number">
                        {t('receivables.amount')}
                      </th>
                      <th scope="col" className="number">
                        {t('receivables.onAccount')}
                      </th>
                      <th scope="col">{t('receivables.status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.payments.map((payment) => (
                      <tr key={payment.id}>
                        <td>
                          <Link to={`/customer-payments/${payment.id}`}>{payment.number}</Link>
                        </td>
                        <td>
                          <DateText value={payment.paymentDate} />
                        </td>
                        <td>
                          {payment.customer.name} <span className="muted">{payment.customer.code}</span>
                        </td>
                        <td>
                          {methodName(payment.method, i18n.language)}
                          {payment.reference && ` · ${payment.reference}`}
                        </td>
                        <td className="number">{birr(payment.amount)}</td>
                        <td className="number">{birr(payment.unallocated)}</td>
                        <td>{t(`receivables.statuses.${payment.status}`)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th scope="row" colSpan={4}>
                        {t('receivables.totalPosted')}
                      </th>
                      <td className="number">
                        <strong>{birr(result.totalAmount)}</strong>
                      </td>
                      <td colSpan={2} />
                    </tr>
                  </tfoot>
                </table>
              </div>
              <div className="pager">
                {page > 1 && (
                  <button type="button" onClick={() => setPage(page - 1)}>
                    {t('receivables.previous')}
                  </button>
                )}
                <span className="muted">
                  {t('receivables.showing', { shown: result.payments.length, total: result.total })}
                </span>
                {page * PAGE_SIZE < result.total && (
                  <button type="button" onClick={() => setPage(page + 1)}>
                    {t('receivables.next')}
                  </button>
                )}
              </div>
            </>
          )
        }
      </QueryState>
    </section>
  );
}
