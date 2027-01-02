import { Money, type Receipt } from '@pms/shared';
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Link, useParams, useSearchParams } from 'react-router';
import { BarcodeSvg } from '../../components/BarcodeSvg.js';
import { QueryState } from '../../components/QueryState.js';
import { useCalendar } from '../../components/useCalendar.js';
import {
  receiptAmount,
  receiptBarcode,
  receiptCell,
  receiptCentred,
  receiptDetail,
  receiptLines,
  receiptSheet,
  receiptStamp,
  receiptTotals,
} from '../../components/receiptStyles.js';
import { formatDateTime } from '../../lib/dates.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { unitName } from '../catalogue/index.js';
import { canPrintLabels } from './DispensingLabelsPage.js';
import { usePrintReceipt, useReceipt } from './queries.js';
import { Button, PageHeader, Radio } from '../../components/ui/index.js';
import { formAlert, textLink } from '../../components/ui/styles.js';

/** Who may follow a sale back to its batches and suppliers (#140); the rule of `/sales/:id/trace`. */
const TRACE_READERS = ['batches.block', 'inventory.adjust', 'reports.stock', 'reports.all'];
const canTrace = (permissions: readonly string[]) => TRACE_READERS.some((code) => permissions.includes(code));

type Width = Receipt['width'];
type Language = Receipt['language'];

/**
 * `/sales/:id/receipt` (#90, FR-POS-7): the receipt of a sale, for a 58 mm or 80 mm printer through the browser's print
 * dialog, in Amharic or English (the browser renders Ge'ez, which many thermal printers cannot). Each print is
 * recorded first: the first is the original, any later one prints COPY. `?print=1` (F9 at the counter) prints at
 * once, at the branch's width and in the language of printed documents.
 */
export function ReceiptPage() {
  const { id = '' } = useParams();
  const receipt = useReceipt(id);
  return <QueryState query={receipt}>{(r) => <ReceiptView receipt={r} />}</QueryState>;
}

function ReceiptView({ receipt }: { receipt: Receipt }) {
  const { t } = useTranslation();
  const { permissions } = useSignedIn();
  const [params] = useSearchParams();
  const [width, setWidth] = useState<Width>(receipt.width);
  const [language, setLanguage] = useState<Language>(receipt.language);
  const [copy, setCopy] = useState(receipt.prints > 0);
  const record = usePrintReceipt(receipt.sale.id);
  const started = useRef(false);

  const print = () => {
    if (record.isPending) return;
    record.mutate(
      { width, language },
      {
        // The stamp the server decided on is on the page before the browser prints it.
        onSuccess: (done) => {
          flushSync(() => setCopy(done.copy));
          window.print();
        },
      },
    );
  };
  useEffect(() => {
    if (params.get('print') !== '1' || started.current) return;
    started.current = true;
    print();
  });

  return (
    <article aria-labelledby="page-title">
      <div className="mx-auto w-full max-w-content print:hidden">
        <PageHeader title={<span id="page-title">{t('receipts.title', { number: receipt.sale.number })}</span>} />
        <p className="mt-0 mb-4 text-body text-text">
          <Link to="/counter" className={textLink}>
            {t('receipts.backToCounter')}
          </Link>
          {receipt.sale.dispensing && !receipt.sale.voided && canPrintLabels(permissions) && (
            <>
              {' · '}
              <Link to={`/sales/${receipt.sale.id}/labels`} className={textLink}>
                {t('receipts.labels')}
              </Link>
            </>
          )}
          {canTrace(permissions) && (
            <>
              {' · '}
              <Link to={`/sales/${receipt.sale.id}/trace`} className={textLink}>
                {t('receipts.trace')}
              </Link>
            </>
          )}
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
        <p className="mt-0 mb-4 text-body text-text-muted">
          {receipt.prints === 0 ? t('receipts.notPrinted') : t('receipts.printed', { count: receipt.prints })}
        </p>
        <Button variant="primary" onClick={print} disabled={record.isPending}>
          {t(receipt.prints === 0 ? 'receipts.print' : 'receipts.printCopy')}
        </Button>
        {record.error && (
          <p role="alert" className={`${formAlert} mt-4`}>
            {errorMessage(t, record.error)}
          </p>
        )}
      </div>
      <PrintedReceipt receipt={receipt} width={width} language={language} copy={copy} />
    </article>
  );
}

/** The receipt as it prints, in its own language whatever the screen's. */
export function PrintedReceipt({
  receipt,
  width,
  language,
  copy,
}: {
  receipt: Receipt;
  width: Width;
  language: Language;
  copy: boolean;
}) {
  const { i18n } = useTranslation();
  const t = i18n.getFixedT(language);
  const calendar = useCalendar();
  const { sale, pharmacy, branch } = receipt;
  const am = language === 'am';
  const birr = (amount: string) => Money.of(amount).format(language);
  const tax = Money.of(sale.taxTotal);
  return (
    <section className={receiptSheet(width)} aria-label={t('receipts.printedLabel')} lang={language}>
      <header className={receiptCentred}>
        <strong>{am ? pharmacy.nameAm : pharmacy.nameEn}</strong>
        <div>{am ? branch.nameAm : branch.nameEn}</div>
        {branch.address && <div>{branch.address}</div>}
        {branch.phone && <div>{t('receipts.phone', { phone: branch.phone })}</div>}
        {pharmacy.tin && <div>{t('receipts.tin', { tin: pharmacy.tin })}</div>}
        {pharmacy.licenceNo && <div>{t('receipts.licence', { licence: pharmacy.licenceNo })}</div>}
      </header>
      {receipt.issuer === 'internal' && <p className={receiptCentred}>{t('receipts.internal')}</p>}
      {copy && <p className={receiptStamp}>{t('receipts.copy')}</p>}
      {sale.voided && <p className={receiptStamp}>{t('receipts.voided', { number: sale.voided.number })}</p>}
      <p>
        {t('receipts.number', { number: sale.number })}
        <br />
        {formatDateTime(sale.createdAt, calendar, language)}
        <br />
        {t('receipts.servedBy', { name: sale.soldBy.name })}
        {sale.customer && (
          <>
            <br />
            {t('receipts.customer', { name: sale.customer.name, code: sale.customer.code })}
          </>
        )}
      </p>
      <table className={receiptLines}>
        <tbody>
          {sale.lines.map((line) => {
            const gross = Money.of(line.unitPrice).times(line.quantity).round();
            const off = Money.of(line.discount).plus(Money.of(line.saleDiscount));
            return (
              <tr key={line.lineNo}>
                <td className={receiptCell}>
                  {line.product.brandName}
                  <br />
                  <span className={receiptDetail}>
                    {line.quantity} {unitName(line.unit, language)} × {birr(line.unitPrice)}
                    {off.isPositive() && (
                      <>
                        <br />
                        {t('receipts.lineDiscount', { amount: birr(off.negate().toFixed()) })}
                      </>
                    )}
                  </span>
                </td>
                <td className={receiptAmount}>
                  {off.isPositive() && (
                    <>
                      <s>{birr(gross.toFixed())}</s>
                      <br />
                    </>
                  )}
                  {birr(line.lineTotal)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <dl className={receiptTotals}>
        {Money.of(sale.discountTotal).isPositive() && (
          <>
            <dt>{t('receipts.discount')}</dt>
            <dd>{birr(Money.of(sale.discountTotal).negate().toFixed())}</dd>
          </>
        )}
        {!Money.of(sale.rounding).isZero() && (
          <>
            <dt>{t('receipts.subtotal')}</dt>
            <dd>{birr(sale.subtotal)}</dd>
            <dt>{t('receipts.rounding')}</dt>
            <dd>{birr(sale.rounding)}</dd>
          </>
        )}
        <dt>
          <strong>{t('receipts.total')}</strong>
        </dt>
        <dd>
          <strong>{birr(sale.total)}</strong>
        </dd>
        {tax.isPositive() && (
          <>
            <dt>{t('receipts.taxIncluded')}</dt>
            <dd>{birr(sale.taxTotal)}</dd>
          </>
        )}
        {sale.payments.map((payment) => (
          <PaymentLines key={payment.method.id} payment={payment} language={language} birr={birr} />
        ))}
        <dt>{t('receipts.change')}</dt>
        <dd>{birr(sale.change)}</dd>
      </dl>
      {receipt.fiscalNumber && <p>{receipt.fiscalNumber}</p>}
      <div className={receiptBarcode}>
        <BarcodeSvg value={sale.number} height={32} />
      </div>
      <p className={receiptCentred}>{t('receipts.thanks')}</p>
    </section>
  );
}

function PaymentLines({
  payment,
  language,
  birr,
}: {
  payment: Receipt['sale']['payments'][number];
  language: Language;
  birr: (amount: string) => string;
}) {
  const { i18n } = useTranslation();
  const t = i18n.getFixedT(language);
  return (
    <>
      <dt>
        {unitName(payment.method, language)}
        {payment.reference && ` (${payment.reference})`}
      </dt>
      <dd>{birr(payment.amount)}</dd>
      {payment.tendered && (
        <>
          <dt>{t('receipts.tendered')}</dt>
          <dd>{birr(payment.tendered)}</dd>
        </>
      )}
    </>
  );
}
