import { PAYABLE_DOCUMENT_STATUSES, type SupplierPaymentQuery } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { useSignedIn } from '../auth/index.js';
import { PaymentTable } from './PaymentTable.js';
import { useSupplierPayments } from './queries.js';

const PAGE_SIZE = 50;
const FILTERS = ['all', ...PAYABLE_DOCUMENT_STATUSES] as const;

/** The branch's payments to suppliers, the latest first. */
export function SupplierPaymentsPage() {
  const { t } = useTranslation();
  const { permissions } = useSignedIn();
  const [query, setQuery] = useState<Partial<SupplierPaymentQuery>>({ status: 'all', page: 1, pageSize: PAGE_SIZE });
  const payments = useSupplierPayments(query);
  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to="/payables">{t('payables.backToPayables')}</Link>
      </p>
      <div className="page-head">
        <h1 id="page-title">{t('payables.paymentsTitle')}</h1>
        {permissions.includes('finance.manage') && (
          <Link className="button primary" to="/payables/payments/new">
            {t('payables.pay')}
          </Link>
        )}
      </div>
      <div className="filters" role="search" aria-label={t('payables.filters')}>
        <SelectField
          label={t('payables.status')}
          value={query.status}
          onChange={(event) =>
            setQuery((current) => ({
              ...current,
              status: event.target.value as SupplierPaymentQuery['status'],
              page: 1,
            }))
          }
        >
          {FILTERS.map((status) => (
            <option key={status} value={status}>
              {t(`payables.statuses.${status}`)}
            </option>
          ))}
        </SelectField>
      </div>
      <QueryState query={payments}>
        {({ payments: list, total }) =>
          list.length === 0 ? (
            <p className="muted">{t('payables.noPayments')}</p>
          ) : (
            <>
              <PaymentTable payments={list} showSupplier />
              {total > list.length && <p className="muted">{t('payables.showing', { shown: list.length, total })}</p>}
            </>
          )
        }
      </QueryState>
    </section>
  );
}
