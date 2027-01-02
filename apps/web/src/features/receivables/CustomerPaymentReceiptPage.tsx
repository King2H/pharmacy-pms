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
import { Button, PageHeader, Radio } from '../../components/ui/index.js';
import { textLink } from '../../components/ui/styles.js';
import {
  receiptAmount,
  receiptBarcode,
  receiptCell,
  receiptCentred,
  receiptLines,
  receiptSheet,
  receiptStamp,
  receiptTotals,
} from '../../components/receiptStyles.js';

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
    <article aria-labelledby="page-title">
      <div className="mx-auto w-full max-w-content print:hidden">
        <PageHeader
          title={<span id="page-title">{t('receivables.receiptTitle', { number: receipt.payment.number })}</span>}
        />
        <p className="mt-0 mb-4 text-body text-text">
          <Link to={`/customer-payments/${receipt.payment.id}`} className={textLink}>
            {t('receivables.backToPayment')}
          </Link>
        </p>
        <div className="mb-4 flex flex-wrap gap-x-8 gap-y-4">
          <fieldset className="m-0 border-0 p-0">
            <legend className="mb-2 p-0 text-body font-semibold text-text">{t('receipts.width')}</legend>
            <div className="flex flex-wrap gap-4">
              {(['58', '80'] as const).map((option) => (
                <Radio
                  key={option}
                  checked={width === option}
                  onChange={() => setWidth(option)}
                  label={t('receipts.mm', { width: option })}
                />
              ))}
            </div>
          </fieldset>
          <fieldset className="m-0 border-0 p-0">
            <legend className="mb-2 p-0 text-body font-semibold text-text">{t('receipts.language')}</legend>
            <div className="flex flex-wrap gap-4">
              {(['am', 'en'] as const).map((option) => (
                <Radio
                  key={option}
                  checked={language === option}
                  onChange={() => setLanguage(option)}
                  label={t(`receipts.languages.${option}`)}
                />
              ))}
            </div>
          </fieldset>
        </div>
        <Button variant="primary" onClick={() => window.print()}>
          {t('receipts.print')}
        </Button>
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
    <section className={receiptSheet(width)} aria-label={t('receivables.printedLabel')} lang={language}>
      <header className={receiptCentred}>
        <strong>{am ? pharmacy.nameAm : pharmacy.nameEn}</strong>
        <div>{am ? branch.nameAm : branch.nameEn}</div>
        {branch.address && <div>{branch.address}</div>}
        {branch.phone && <div>{t('receipts.phone', { phone: branch.phone })}</div>}
        {pharmacy.tin && <div>{t('receipts.tin', { tin: pharmacy.tin })}</div>}
        {pharmacy.licenceNo && <div>{t('receipts.licence', { licence: pharmacy.licenceNo })}</div>}
      </header>
      <p className={receiptCentred}>{t('receivables.receiptHeading')}</p>
      {payment.status === 'voided' && <p className={receiptStamp}>{t('receivables.receiptVoided')}</p>}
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
        <table className={receiptLines}>
          <tbody>
            {counted.map((line) => (
              <tr key={`${line.saleId}-${line.createdAt}`}>
                <td className={receiptCell}>{t('receivables.receiptSale', { number: line.saleNumber })}</td>
                <td className={receiptAmount}>{birr(line.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <dl className={receiptTotals}>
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
      <div className={receiptBarcode}>
        <BarcodeSvg value={payment.number} height={32} />
      </div>
      <p className={receiptCentred}>{t('receipts.thanks')}</p>
    </section>
  );
}
