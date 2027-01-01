import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { ButtonLink, EmptyState, PageContainer, PageHeader } from '../../components/ui/index.js';
import { sectionHeading } from '../../components/ui/styles.js';
import { useSignedIn } from '../auth/index.js';
import { InvoiceTable } from './InvoiceTable.js';
import { PaymentTable } from './PaymentTable.js';
import { useSupplierInvoices, useSupplierPayments } from './queries.js';

/** One supplier's account at the branch: what is unpaid and the latest payments. */
export function SupplierAccountPage() {
  const { id = '' } = useParams();
  const { t } = useTranslation();
  const { permissions } = useSignedIn();
  const invoices = useSupplierInvoices({ supplierId: id, status: 'unpaid', pageSize: 200 });
  const payments = useSupplierPayments({ supplierId: id, pageSize: 20 });
  const supplier = invoices.data?.invoices[0]?.supplier ?? payments.data?.payments[0]?.supplier;
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{ to: '/payables', label: t('payables.backToPayables') }}
          title={
            <span id="page-title">
              {supplier ? t('payables.accountTitle', { name: supplier.name }) : t('payables.account')}
            </span>
          }
          actions={
            permissions.includes('finance.manage') && (
              <ButtonLink variant="primary" to={`/payables/payments/new?supplier=${id}`}>
                {t('payables.pay')}
              </ButtonLink>
            )
          }
        />
        <QueryState query={invoices}>
          {({ invoices: list }) =>
            list.length === 0 ? (
              <>
                <h2 className={sectionHeading}>{t('payables.unpaidInvoices')}</h2>
                <EmptyState message={t('payables.noUnpaid')} />
              </>
            ) : (
              <InvoiceTable invoices={list} caption={t('payables.unpaidInvoices')} />
            )
          }
        </QueryState>
        <QueryState query={payments}>
          {({ payments: list }) =>
            list.length === 0 ? (
              <>
                <h2 className={sectionHeading}>{t('payables.latestPayments')}</h2>
                <EmptyState message={t('payables.noPayments')} />
              </>
            ) : (
              <PaymentTable payments={list} caption={t('payables.latestPayments')} />
            )
          }
        </QueryState>
      </section>
    </PageContainer>
  );
}
