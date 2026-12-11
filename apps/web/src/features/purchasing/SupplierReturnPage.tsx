import { formatExpiry, Money, type SupplierReturn } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { localName } from '../catalogue/index.js';
import { useSupplierReturn } from './queries.js';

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
      <p className="no-print">
        <Link to="/supplier-returns">{t('supplierReturns.backToList')}</Link>{' '}
        <button type="button" onClick={() => window.print()}>
          {t('supplierReturns.print')}
        </button>
      </p>
      <h1 id="page-title">{t('supplierReturns.returnTitle', { number: r.number })}</h1>
      <dl className="details">
        <div>
          <dt>{t('supplierReturns.supplier')}</dt>
          <dd>
            {r.supplier.name} ({r.supplier.code})
          </dd>
        </div>
        <div>
          <dt>{t('supplierReturns.date')}</dt>
          <dd>
            <DateText value={r.businessDate} />
          </dd>
        </div>
        <div>
          <dt>{t('supplierReturns.reason')}</dt>
          <dd>{t(`supplierReturns.reasons.${r.reason}`)}</dd>
        </div>
        <div>
          <dt>{t('supplierReturns.supplierReference')}</dt>
          <dd>{r.supplierReference ?? none}</dd>
        </div>
        <div>
          <dt>{t('supplierReturns.note')}</dt>
          <dd>{r.note ?? none}</dd>
        </div>
        <div>
          <dt>{t('supplierReturns.createdBy')}</dt>
          <dd>{r.createdBy ?? none}</dd>
        </div>
        {withCost && (
          <>
            <div>
              <dt>{t('supplierReturns.value')}</dt>
              <dd>{money(r.value)}</dd>
            </div>
            <div>
              <dt>{t('supplierReturns.creditDue')}</dt>
              <dd>{money(r.creditDue)}</dd>
            </div>
            <div>
              <dt>{t('supplierReturns.credited')}</dt>
              <dd>{money(r.credited)}</dd>
            </div>
          </>
        )}
      </dl>
      {outstanding?.isPositive() && (
        <p role="status" className="notice">
          {t(r.requestCredit ? 'supplierReturns.stillOwed' : 'supplierReturns.noCreditAsked', {
            amount: outstanding.format(language),
          })}
        </p>
      )}
      <h2 id="lines-title">{t('supplierReturns.linesTitle')}</h2>
      <table aria-labelledby="lines-title">
        <thead>
          <tr>
            <th scope="col">{t('quarantine.product')}</th>
            <th scope="col">{t('quarantine.batch')}</th>
            <th scope="col">{t('supplierReturns.receivedOn')}</th>
            <th scope="col" className="number">
              {t('supplierReturns.baseUnits')}
            </th>
            {withCost && (
              <th scope="col" className="number">
                {t('supplierReturns.value')}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {r.lines.map((line) => (
            <tr key={line.lineNo}>
              <td>
                {line.product.brandName} ({line.product.internalCode})
              </td>
              <td>
                {line.lot.batchNo} · {formatExpiry({ date: line.lot.expiryDate, precision: line.lot.expiryPrecision })}{' '}
                · {localName(line.location, language)}
              </td>
              <td>{line.goodsReceipt?.number ?? t('supplierReturns.noReceipt')}</td>
              <td className="number">{line.quantity}</td>
              {withCost && <td className="number">{money(line.value)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      {r.creditNotes.length > 0 && (
        <>
          <h2 id="credit-title">{t('supplierReturns.creditNotesTitle')}</h2>
          <table aria-labelledby="credit-title">
            <thead>
              <tr>
                <th scope="col">{t('supplierReturns.number')}</th>
                <th scope="col">{t('supplierReturns.invoice')}</th>
                <th scope="col" className="number">
                  {t('supplierReturns.amount')}
                </th>
                <th scope="col" className="number">
                  {t('supplierReturns.vat')}
                </th>
                <th scope="col">{t('supplierReturns.status')}</th>
              </tr>
            </thead>
            <tbody>
              {r.creditNotes.map((note) => (
                <tr key={note.id}>
                  <td>{note.number}</td>
                  <td>{note.invoiceNo}</td>
                  <td className="number">{money(note.amount)}</td>
                  <td className="number">{money(note.taxAmount)}</td>
                  <td>{t(`supplierReturns.statuses.${note.status}`)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <footer className="document-signatures">
        <p>{t('supplierReturns.releasedBy')}: ______________________</p>
        <p>{t('supplierReturns.receivedBy')}: ______________________</p>
      </footer>
    </article>
  );
}
