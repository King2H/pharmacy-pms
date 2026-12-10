import type { SupplierPayment } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { birr } from './labels.js';
import { useSupplierPayment, useVoidSupplierPayment } from './queries.js';
import { VoidForm } from './VoidForm.js';

/** One payment to a supplier and the invoices it settled. */
export function SupplierPaymentPage() {
  const { id = '' } = useParams();
  const payment = useSupplierPayment(id);
  return <QueryState query={payment}>{(p) => <PaymentView payment={p} />}</QueryState>;
}

function PaymentView({ payment }: { payment: SupplierPayment }) {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const voidPayment = useVoidSupplierPayment(payment.id);
  const [voiding, setVoiding] = useState(false);
  const none = t('common.none');
  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to="/payables/payments">{t('payables.backToPayments')}</Link>
      </p>
      <div className="page-head">
        <h1 id="page-title">{t('payables.paymentTitle', { number: payment.number })}</h1>
        {permissions.includes('finance.manage') && payment.status === 'posted' && !voiding && (
          <button type="button" onClick={() => setVoiding(true)}>
            {t('payables.voidPayment')}
          </button>
        )}
      </div>
      {voidPayment.error && (
        <p role="alert" className="form-error">
          {errorMessage(t, voidPayment.error)}
        </p>
      )}
      {voiding && (
        <VoidForm
          busy={voidPayment.isPending}
          onVoid={(reason) => voidPayment.mutate({ reason }, { onSuccess: () => setVoiding(false) })}
          onKeep={() => setVoiding(false)}
        />
      )}
      <dl className="details">
        <div>
          <dt>{t('payables.status')}</dt>
          <dd>{t(`payables.statuses.${payment.status}`)}</dd>
        </div>
        <div>
          <dt>{t('payables.supplier')}</dt>
          <dd>
            <Link to={`/payables/suppliers/${payment.supplier.id}`}>{payment.supplier.name}</Link> (
            {payment.supplier.code})
          </dd>
        </div>
        <div>
          <dt>{t('payables.paymentDate')}</dt>
          <dd>
            <DateText value={payment.paymentDate} />
          </dd>
        </div>
        <div>
          <dt>{t('payables.method')}</dt>
          <dd>{t(`payables.methods.${payment.method}`)}</dd>
        </div>
        <div>
          <dt>{t('payables.reference')}</dt>
          <dd>{payment.reference ?? none}</dd>
        </div>
        <div>
          <dt>{t('payables.settled')}</dt>
          <dd>{birr(payment.amount, i18n.language)}</dd>
        </div>
        <div>
          <dt>{t('payables.withheld')}</dt>
          <dd>
            {birr(payment.withholdingAmount, i18n.language)}
            {payment.withholdingRate && ` (${payment.withholdingRate}%)`}
          </dd>
        </div>
        <div>
          <dt>{t('payables.paid')}</dt>
          <dd>
            <strong>{birr(payment.paidAmount, i18n.language)}</strong>
          </dd>
        </div>
        <div>
          <dt>{t('payables.recordedBy')}</dt>
          <dd>{payment.createdBy ?? none}</dd>
        </div>
        <div>
          <dt>{t('payables.notes')}</dt>
          <dd>{payment.notes ?? none}</dd>
        </div>
        {payment.voidReason && (
          <div>
            <dt>{t('payables.voidReason')}</dt>
            <dd>{payment.voidReason}</dd>
          </div>
        )}
      </dl>
      <h2>{t('payables.invoicesSettled')}</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">{t('payables.invoiceNo')}</th>
            <th scope="col">{t('payables.dueDate')}</th>
            <th scope="col">{t('payables.settled')}</th>
            <th scope="col">{t('payables.withheld')}</th>
          </tr>
        </thead>
        <tbody>
          {payment.allocations.map((allocation) => (
            <tr key={allocation.invoiceId}>
              <td>
                <Link to={`/payables/invoices/${allocation.invoiceId}`}>{allocation.invoiceNo}</Link>
              </td>
              <td>
                <DateText value={allocation.dueDate} />
              </td>
              <td>{birr(allocation.amount, i18n.language)}</td>
              <td>{birr(allocation.withholdingAmount, i18n.language)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
