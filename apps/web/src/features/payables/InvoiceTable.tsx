import { Money, type SupplierInvoiceSummary } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { birr } from './labels.js';

/** Supplier invoices with what is open on each and how late. */
export function InvoiceTable({ invoices }: { invoices: readonly SupplierInvoiceSummary[] }) {
  const { t, i18n } = useTranslation();
  return (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">{t('payables.invoiceNo')}</th>
            <th scope="col">{t('payables.invoiceDate')}</th>
            <th scope="col">{t('payables.dueDate')}</th>
            <th scope="col">{t('payables.amount')}</th>
            <th scope="col">{t('payables.settled')}</th>
            <th scope="col">{t('payables.open')}</th>
            <th scope="col">{t('payables.overdue')}</th>
          </tr>
        </thead>
        <tbody>
          {invoices.map((invoice) => (
            <tr key={invoice.id}>
              <td>
                <Link to={`/payables/invoices/${invoice.id}`}>{invoice.invoiceNo}</Link>
              </td>
              <td>
                <DateText value={invoice.invoiceDate} />
              </td>
              <td>
                <DateText value={invoice.dueDate} />
              </td>
              <td>{birr(invoice.amount, i18n.language)}</td>
              <td>{birr(settledOf(invoice), i18n.language)}</td>
              <td>
                <strong>{birr(invoice.open, i18n.language)}</strong>
              </td>
              <td>
                {invoice.daysOverdue > 0
                  ? t('payables.daysOverdue', { count: invoice.daysOverdue })
                  : t('payables.notDue')}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Paid and credited, in one figure: what is no longer owed. */
const settledOf = (invoice: SupplierInvoiceSummary) => Money.of(invoice.paid).plus(Money.of(invoice.credited));
