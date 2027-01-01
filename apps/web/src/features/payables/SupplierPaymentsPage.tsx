import { PAYABLE_DOCUMENT_STATUSES, type SupplierPaymentQuery } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { ButtonLink, EmptyState, FilterBar, PageContainer, PageHeader } from '../../components/ui/index.js';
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{ to: '/payables', label: t('payables.backToPayables') }}
          title={<span id="page-title">{t('payables.paymentsTitle')}</span>}
          actions={
            permissions.includes('finance.manage') && (
              <ButtonLink variant="primary" to="/payables/payments/new">
                {t('payables.pay')}
              </ButtonLink>
            )
          }
        />
        <FilterBar role="search" label={t('payables.filters')}>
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
        </FilterBar>
        <QueryState query={payments}>
          {({ payments: list, total }) =>
            list.length === 0 ? (
              <EmptyState message={t('payables.noPayments')} />
            ) : (
              <>
                <PaymentTable payments={list} showSupplier />
                {total > list.length && (
                  <p className="m-0 text-body text-text-muted">
                    {t('payables.showing', { shown: list.length, total })}
                  </p>
                )}
              </>
            )
          }
        </QueryState>
      </section>
    </PageContainer>
  );
}
