import { Money, type CustomerPaymentReceipt } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { BarcodeSvg } from '../../components/BarcodeSvg.js';
import { QueryState } from '../../components/QueryState.js';
import { useCalendar } from '../../components/useCalendar.js';
import { formatDate } from '../../lib/dates.js';
import { methodName } from './labels.js';
import { useCustomerPaymentReceipt } from './queries.js';

type Width = CustomerPaymentReceipt['width'];
type Language = CustomerPaymentReceipt['language'];

/**
 * `/customer-payments/:id/receipt` (#128): the receipt handed to a customer who paid back credit, for a 58 mm or
 * 80 mm printer through the browser's print dialog, in Amharic or English. It shows what the payment settled and what
 * the customer still owes.
 */
export function CustomerPaymentReceiptPage() {
  const { id = '' } = useParams();
  const receipt = useCustomerPaymentReceipt(id);
  return <QueryState query={receipt}>{(r) => <ReceiptView receipt={r} />}</QueryState>;
}

function ReceiptView({ receipt }: { receipt: CustomerPaymentReceipt }) {
  const { t } = useTranslation();
  const [width, setWidth] = useState<Width>(receipt.width);
  const [language, setLanguage] = useState<Language>(receipt.language);
  return (
    <article aria-labelledby="page-title" className="receipt-page">
      <div className="no-print">
        <h1 id="page-title">{t('receivables.receiptTitle', { number: receipt.payment.number })}</h1>
        <p>
          <Link to={`/customer-payments/${receipt.payment.id}`}>{t('receivables.backToPayment')}</Link>
        </p>
        <fieldset className="inline-options">
          <legend>{t('receipts.width')}</legend>
          {(['58', '80'] as const).map((option) => (
            <label key={option}>
              <input type="radio" checked={width === option} onChange={() => setWidth(option)} />
              {t('receipts.mm', { width: option })}
            </label>
          ))}
        </fieldset>
        <fieldset className="inline-options">
          <legend>{t('receipts.language')}</legend>
          {(['am', 'en'] as const).map((option) => (
            <label key={option}>
              <input type="radio" checked={language === option} onChange={() => setLanguage(option)} />
              {t(`receipts.languages.${option}`)}
            </label>
          ))}
        </fieldset>
        <button type="button" className="primary" onClick={() => window.print()}>
          {t('receipts.print')}
        </button>
      </div>
      <PrintedPaymentReceipt receipt={receipt} width={width} language={language} />
    </article>
  );
}

/** The receipt as it prints, in its own language whatever the screen's. */
export function PrintedPaymentReceipt({
  receipt,
  width,
  language,
}: {
  receipt: CustomerPaymentReceipt;
  width: Width;
  language: Language;
}) {
  const { i18n } = useTranslation();
  const t = i18n.getFixedT(language);
  const calendar = useCalendar();
  const { payment, pharmacy, branch } = receipt;
  const am = language === 'am';
  const birr = (amount: string) => Money.of(amount).format(language);
  const counted = payment.allocations.filter((line) => line.counts);
  return (
    <section className={`receipt receipt-${width}`} aria-label={t('receivables.printedLabel')} lang={language}>
      <header>
        <strong>{am ? pharmacy.nameAm : pharmacy.nameEn}</strong>
        <div>{am ? branch.nameAm : branch.nameEn}</div>
        {branch.address && <div>{branch.address}</div>}
        {branch.phone && <div>{t('receipts.phone', { phone: branch.phone })}</div>}
        {pharmacy.tin && <div>{t('receipts.tin', { tin: pharmacy.tin })}</div>}
        {pharmacy.licenceNo && <div>{t('receipts.licence', { licence: pharmacy.licenceNo })}</div>}
      </header>
      <p className="receipt-label">{t('receivables.receiptHeading')}</p>
      {payment.status === 'voided' && <p className="receipt-copy">{t('receivables.receiptVoided')}</p>}
      <p>
        {t('receipts.number', { number: payment.number })}
        <br />
        {t('receivables.receiptDate', { date: formatDate(payment.paymentDate, calendar, language) })}
        <br />
        {t('receipts.customer', { name: payment.customer.name, code: payment.customer.code })}
        {payment.payer && (
          <>
            <br />
            {t('receivables.receiptPayer', { payer: payment.payer })}
          </>
        )}
        <br />
        {t('receipts.servedBy', { name: payment.createdBy.name })}
      </p>
      {counted.length > 0 && (
        <table>
          <tbody>
            {counted.map((line) => (
              <tr key={`${line.saleId}-${line.createdAt}`}>
                <td>{t('receivables.receiptSale', { number: line.saleNumber })}</td>
                <td className="amount">{birr(line.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <dl className="receipt-totals">
        <dt>
          <strong>{t('receivables.receiptPaid')}</strong>
        </dt>
        <dd>
          <strong>{birr(payment.amount)}</strong>
        </dd>
        <dt>
          {methodName(payment.method, language)}
          {payment.reference && ` (${payment.reference})`}
        </dt>
        <dd>{birr(payment.amount)}</dd>
        {Money.of(payment.unallocated).isPositive() && (
          <>
            <dt>{t('receivables.receiptOnAccount')}</dt>
            <dd>{birr(payment.unallocated)}</dd>
          </>
        )}
        <dt>{t('receivables.receiptBalance')}</dt>
        <dd>{birr(payment.customerBalance)}</dd>
      </dl>
      <div className="receipt-barcode">
        <BarcodeSvg value={payment.number} height={32} />
      </div>
      <p className="receipt-thanks">{t('receipts.thanks')}</p>
    </section>
  );
}
