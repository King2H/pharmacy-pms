import { formatExpiry, Money, type SupplierReturn } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import {
  DocumentDetails,
  DocumentTable,
  DocumentTd,
  DocumentTh,
  documentHeading,
  documentSignatures,
  documentTitle,
} from '../../components/PrintedDocument.js';
import { Button } from '../../components/ui/index.js';
import { textLink } from '../../components/ui/styles.js';
import { localName } from '../catalogue/index.js';
import { useSupplierReturn } from './queries.js';

/** Money the supplier still owes: marked by a red edge, on screen and on paper. */
const owedNotice = 'my-4 border-0 border-l-3 border-solid border-danger px-3 py-[0.4rem]';

/** One return to a supplier (#68): the note that goes with the goods, and the credit it raised. */
export function SupplierReturnPage() {
  const { id = '' } = useParams();
  const supplierReturn = useSupplierReturn(id);
  return <QueryState query={supplierReturn}>{(r) => <ReturnView supplierReturn={r} />}</QueryState>;
}

function ReturnView({ supplierReturn: r }: { supplierReturn: SupplierReturn }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'am' ? 'am' : 'en';
  const money = (value: string | null) => (value === null ? '—' : Money.of(value).format(language));
  const none = t('common.none');
  const withCost = r.value !== null;
  const outstanding =
    r.creditDue !== null && r.credited !== null ? Money.of(r.creditDue).minus(Money.of(r.credited)) : null;
  return (
    <article className="printed-document" aria-labelledby="page-title">
      <p className="mt-0 mb-4 flex flex-wrap items-center gap-4 print:hidden">
        <Link to="/supplier-returns" className={textLink}>
          {t('supplierReturns.backToList')}
        </Link>
        <Button onClick={() => window.print()}>{t('supplierReturns.print')}</Button>
      </p>
      <h1 id="page-title" className={`mt-0 mb-4 ${documentTitle}`}>
        {t('supplierReturns.returnTitle', { number: r.number })}
      </h1>
      <DocumentDetails
        items={[
          {
            label: t('supplierReturns.supplier'),
            value: (
              <>
                {r.supplier.name} ({r.supplier.code})
              </>
            ),
          },
          { label: t('supplierReturns.date'), value: <DateText value={r.businessDate} /> },
          { label: t('supplierReturns.reason'), value: t(`supplierReturns.reasons.${r.reason}`) },
          { label: t('supplierReturns.supplierReference'), value: r.supplierReference ?? none },
          { label: t('supplierReturns.note'), value: r.note ?? none },
          { label: t('supplierReturns.createdBy'), value: r.createdBy ?? none },
          withCost && { label: t('supplierReturns.value'), value: money(r.value) },
          withCost && { label: t('supplierReturns.creditDue'), value: money(r.creditDue) },
          withCost && { label: t('supplierReturns.credited'), value: money(r.credited) },
        ]}
      />
      {outstanding?.isPositive() && (
        <p role="status" className={owedNotice}>
          {t(r.requestCredit ? 'supplierReturns.stillOwed' : 'supplierReturns.noCreditAsked', {
            amount: outstanding.format(language),
          })}
        </p>
      )}
      <h2 id="lines-title" className={documentHeading}>
        {t('supplierReturns.linesTitle')}
      </h2>
      <DocumentTable labelledBy="lines-title">
        <thead>
          <tr>
            <DocumentTh>{t('quarantine.product')}</DocumentTh>
            <DocumentTh>{t('quarantine.batch')}</DocumentTh>
            <DocumentTh>{t('supplierReturns.receivedOn')}</DocumentTh>
            <DocumentTh numeric>{t('supplierReturns.baseUnits')}</DocumentTh>
            {withCost && <DocumentTh numeric>{t('supplierReturns.value')}</DocumentTh>}
          </tr>
        </thead>
        <tbody>
          {r.lines.map((line) => (
            <tr key={line.lineNo}>
              <DocumentTd>
                {line.product.brandName} ({line.product.internalCode})
              </DocumentTd>
              <DocumentTd>
                {line.lot.batchNo} · {formatExpiry({ date: line.lot.expiryDate, precision: line.lot.expiryPrecision })}{' '}
                · {localName(line.location, language)}
              </DocumentTd>
              <DocumentTd>{line.goodsReceipt?.number ?? t('supplierReturns.noReceipt')}</DocumentTd>
              <DocumentTd numeric>{line.quantity}</DocumentTd>
              {withCost && <DocumentTd numeric>{money(line.value)}</DocumentTd>}
            </tr>
          ))}
        </tbody>
      </DocumentTable>
      {r.creditNotes.length > 0 && (
        <>
          <h2 id="credit-title" className={documentHeading}>
            {t('supplierReturns.creditNotesTitle')}
          </h2>
          <DocumentTable labelledBy="credit-title">
            <thead>
              <tr>
                <DocumentTh>{t('supplierReturns.number')}</DocumentTh>
                <DocumentTh>{t('supplierReturns.invoice')}</DocumentTh>
                <DocumentTh numeric>{t('supplierReturns.amount')}</DocumentTh>
                <DocumentTh numeric>{t('supplierReturns.vat')}</DocumentTh>
                <DocumentTh>{t('supplierReturns.status')}</DocumentTh>
              </tr>
            </thead>
            <tbody>
              {r.creditNotes.map((note) => (
                <tr key={note.id}>
                  <DocumentTd>{note.number}</DocumentTd>
                  <DocumentTd>{note.invoiceNo}</DocumentTd>
                  <DocumentTd numeric>{money(note.amount)}</DocumentTd>
                  <DocumentTd numeric>{money(note.taxAmount)}</DocumentTd>
                  <DocumentTd>{t(`supplierReturns.statuses.${note.status}`)}</DocumentTd>
                </tr>
              ))}
            </tbody>
          </DocumentTable>
        </>
      )}
      <footer className={documentSignatures}>
        <p>{t('supplierReturns.releasedBy')}: ______________________</p>
        <p>{t('supplierReturns.receivedBy')}: ______________________</p>
      </footer>
    </article>
  );
}
