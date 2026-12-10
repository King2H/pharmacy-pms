import type { SupplierPaymentSummary } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { birr } from './labels.js';

/** Supplier payments: what each settled, withheld and paid. */
export function PaymentTable({
  payments,
  showSupplier = false,
}: {
  payments: readonly SupplierPaymentSummary[];
  showSupplier?: boolean;
}) {
  const { t, i18n } = useTranslation();
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">{t('payables.paymentNumber')}</th>
            <th scope="col">{t('payables.paymentDate')}</th>
            {showSupplier && <th scope="col">{t('payables.supplier')}</th>}
            <th scope="col">{t('payables.method')}</th>
            <th scope="col">{t('payables.settled')}</th>
            <th scope="col">{t('payables.withheld')}</th>
            <th scope="col">{t('payables.paid')}</th>
            <th scope="col">{t('payables.status')}</th>
          </tr>
        </thead>
        <tbody>
          {payments.map((payment) => (
            <tr key={payment.id}>
              <td>
                <Link to={`/payables/payments/${payment.id}`}>{payment.number}</Link>
              </td>
              <td>
                <DateText value={payment.paymentDate} />
              </td>
              {showSupplier && <td>{payment.supplier.name}</td>}
              <td>{t(`payables.methods.${payment.method}`)}</td>
              <td>{birr(payment.amount, i18n.language)}</td>
              <td>{birr(payment.withholdingAmount, i18n.language)}</td>
              <td>{birr(payment.paidAmount, i18n.language)}</td>
              <td>{t(`payables.statuses.${payment.status}`)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
