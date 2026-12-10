import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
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
    <section aria-labelledby="page-title">
      <p>
        <Link to="/payables">{t('payables.backToPayables')}</Link>
      </p>
      <div className="page-head">
        <h1 id="page-title">
          {supplier ? t('payables.accountTitle', { name: supplier.name }) : t('payables.account')}
        </h1>
        {permissions.includes('finance.manage') && (
          <Link className="button primary" to={`/payables/payments/new?supplier=${id}`}>
            {t('payables.pay')}
          </Link>
        )}
      </div>
      <h2>{t('payables.unpaidInvoices')}</h2>
      <QueryState query={invoices}>
        {({ invoices: list }) =>
          list.length === 0 ? <p className="muted">{t('payables.noUnpaid')}</p> : <InvoiceTable invoices={list} />
        }
      </QueryState>
      <h2>{t('payables.latestPayments')}</h2>
      <QueryState query={payments}>
        {({ payments: list }) =>
          list.length === 0 ? <p className="muted">{t('payables.noPayments')}</p> : <PaymentTable payments={list} />
        }
      </QueryState>
    </section>
  );
}
