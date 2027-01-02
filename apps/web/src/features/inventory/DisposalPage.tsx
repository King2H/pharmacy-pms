import { formatExpiry, Money, type Disposal } from '@pms/shared';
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
  documentTitle,
} from '../../components/PrintedDocument.js';
import { Button } from '../../components/ui/index.js';
import { textLink } from '../../components/ui/styles.js';
import { localName } from '../catalogue/index.js';
import { useDisposal } from './queries.js';

/** One disposal (#68), as the record kept for the authority: printed with a line for each witness to sign. */
export function DisposalPage() {
  const { id = '' } = useParams();
  const disposal = useDisposal(id);
  return <QueryState query={disposal}>{(d) => <DisposalView disposal={d} />}</QueryState>;
}

function DisposalView({ disposal }: { disposal: Disposal }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'am' ? 'am' : 'en';
  const money = (value: string | null) => (value === null ? '—' : Money.of(value).format(language));
  const none = t('common.none');
  const withCost = disposal.value !== null;
  return (
    <article className="printed-document" aria-labelledby="page-title">
      <p className="mt-0 mb-4 flex flex-wrap items-center gap-4 print:hidden">
        <Link to="/disposals" className={textLink}>
          {t('disposals.backToList')}
        </Link>
        <Button onClick={() => window.print()}>{t('disposals.print')}</Button>
      </p>
      <h1 id="page-title" className={`mt-0 mb-4 ${documentTitle}`}>
        {t('disposals.disposalTitle', { number: disposal.number })}
      </h1>
      <DocumentDetails
        items={[
          {
            label: t('disposals.method'),
            value: (
              <>
                {t(`disposals.methods.${disposal.method}`)}
                {disposal.methodNote && ` · ${disposal.methodNote}`}
              </>
            ),
          },
          { label: t('disposals.disposedOn'), value: <DateText value={disposal.disposedOn} /> },
          { label: t('disposals.authorityReference'), value: disposal.authorityReference ?? none },
          { label: t('disposals.note'), value: disposal.note ?? none },
          { label: t('disposals.createdBy'), value: disposal.createdBy ?? none },
          withCost && { label: t('disposals.value'), value: money(disposal.value) },
        ]}
      />
      <h2 id="lines-title" className={documentHeading}>
        {t('disposals.linesTitle')}
      </h2>
      <DocumentTable labelledBy="lines-title">
        <thead>
          <tr>
            <DocumentTh>{t('quarantine.product')}</DocumentTh>
            <DocumentTh>{t('quarantine.batch')}</DocumentTh>
            <DocumentTh>{t('disposals.location')}</DocumentTh>
            <DocumentTh numeric>{t('disposals.baseUnits')}</DocumentTh>
            {withCost && <DocumentTh numeric>{t('disposals.value')}</DocumentTh>}
          </tr>
        </thead>
        <tbody>
          {disposal.lines.map((line) => (
            <tr key={line.lineNo}>
              <DocumentTd>
                {line.product.brandName} ({line.product.internalCode})
              </DocumentTd>
              <DocumentTd>
                {line.lot.batchNo} · {formatExpiry({ date: line.lot.expiryDate, precision: line.lot.expiryPrecision })}
              </DocumentTd>
              <DocumentTd>{localName(line.location, language)}</DocumentTd>
              <DocumentTd numeric>{line.quantity}</DocumentTd>
              {withCost && <DocumentTd numeric>{money(line.value)}</DocumentTd>}
            </tr>
          ))}
        </tbody>
      </DocumentTable>
      <h2 id="witnesses-title" className={documentHeading}>
        {t('disposals.witnessesTitle')}
      </h2>
      <DocumentTable labelledBy="witnesses-title">
        <thead>
          <tr>
            <DocumentTh>{t('disposals.name')}</DocumentTh>
            <DocumentTh>{t('disposals.role')}</DocumentTh>
            <DocumentTh>{t('disposals.signature')}</DocumentTh>
          </tr>
        </thead>
        <tbody>
          {disposal.witnesses.map((witness) => (
            <tr key={witness.name}>
              <DocumentTd signature>{witness.name}</DocumentTd>
              <DocumentTd signature>{witness.role}</DocumentTd>
              <DocumentTd signature />
            </tr>
          ))}
        </tbody>
      </DocumentTable>
    </article>
  );
}
