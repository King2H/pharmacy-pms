import { Money, type SupplierInvoiceSummary } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { Table, Td, Th } from '../../components/ui/index.js';
import { textLink } from '../../components/ui/styles.js';
import { birr } from './labels.js';

/** Supplier invoices with what is open on each and how late. */
export function InvoiceTable({ invoices, caption }: { invoices: readonly SupplierInvoiceSummary[]; caption?: string }) {
  const { t, i18n } = useTranslation();
  return (
    <Table caption={caption}>
      <thead>
        <tr>
          <Th>{t('payables.invoiceNo')}</Th>
          <Th>{t('payables.invoiceDate')}</Th>
          <Th>{t('payables.dueDate')}</Th>
          <Th numeric>{t('payables.amount')}</Th>
          <Th numeric>{t('payables.settled')}</Th>
          <Th numeric>{t('payables.open')}</Th>
          <Th>{t('payables.overdue')}</Th>
        </tr>
      </thead>
      <tbody>
        {invoices.map((invoice) => (
          <tr key={invoice.id}>
            <Td>
              <Link to={`/payables/invoices/${invoice.id}`} className={textLink}>
                {invoice.invoiceNo}
              </Link>
            </Td>
            <Td>
              <DateText value={invoice.invoiceDate} />
            </Td>
            <Td>
              <DateText value={invoice.dueDate} />
            </Td>
            <Td numeric>{birr(invoice.amount, i18n.language)}</Td>
            <Td numeric>{birr(settledOf(invoice), i18n.language)}</Td>
            <Td numeric>
              <strong className="font-semibold">{birr(invoice.open, i18n.language)}</strong>
            </Td>
            <Td>
              {invoice.daysOverdue > 0
                ? t('payables.daysOverdue', { count: invoice.daysOverdue })
                : t('payables.notDue')}
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

/** Paid and credited, in one figure: what is no longer owed. */
const settledOf = (invoice: SupplierInvoiceSummary) => Money.of(invoice.paid).plus(Money.of(invoice.credited));
