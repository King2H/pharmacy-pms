import type { SupplierPaymentSummary } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { Table, Td, Th } from '../../components/ui/index.js';
import { textLink } from '../../components/ui/styles.js';
import { birr } from './labels.js';

/** Supplier payments: what each settled, withheld and paid. */
export function PaymentTable({
  payments,
  showSupplier = false,
  caption,
}: {
  payments: readonly SupplierPaymentSummary[];
  showSupplier?: boolean;
  caption?: string;
}) {
  const { t, i18n } = useTranslation();
  return (
    <Table caption={caption}>
      <thead>
        <tr>
          <Th>{t('payables.paymentNumber')}</Th>
          <Th>{t('payables.paymentDate')}</Th>
          {showSupplier && <Th>{t('payables.supplier')}</Th>}
          <Th>{t('payables.method')}</Th>
          <Th numeric>{t('payables.settled')}</Th>
          <Th numeric>{t('payables.withheld')}</Th>
          <Th numeric>{t('payables.paid')}</Th>
          <Th>{t('payables.status')}</Th>
        </tr>
      </thead>
      <tbody>
        {payments.map((payment) => (
          <tr key={payment.id}>
            <Td>
              <Link to={`/payables/payments/${payment.id}`} className={textLink}>
                {payment.number}
              </Link>
            </Td>
            <Td>
              <DateText value={payment.paymentDate} />
            </Td>
            {showSupplier && <Td>{payment.supplier.name}</Td>}
            <Td>{t(`payables.methods.${payment.method}`)}</Td>
            <Td numeric>{birr(payment.amount, i18n.language)}</Td>
            <Td numeric>{birr(payment.withholdingAmount, i18n.language)}</Td>
            <Td numeric>{birr(payment.paidAmount, i18n.language)}</Td>
            <Td>{t(`payables.statuses.${payment.status}`)}</Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
