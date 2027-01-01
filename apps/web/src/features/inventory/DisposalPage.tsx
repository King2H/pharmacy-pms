import { formatExpiry, Money, type Disposal } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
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
      <h1 id="page-title">{t('disposals.disposalTitle', { number: disposal.number })}</h1>
      <dl className="details">
        <div>
          <dt>{t('disposals.method')}</dt>
          <dd>
            {t(`disposals.methods.${disposal.method}`)}
            {disposal.methodNote && ` · ${disposal.methodNote}`}
          </dd>
        </div>
        <div>
          <dt>{t('disposals.disposedOn')}</dt>
          <dd>
            <DateText value={disposal.disposedOn} />
          </dd>
        </div>
        <div>
          <dt>{t('disposals.authorityReference')}</dt>
          <dd>{disposal.authorityReference ?? none}</dd>
        </div>
        <div>
          <dt>{t('disposals.note')}</dt>
          <dd>{disposal.note ?? none}</dd>
        </div>
        <div>
          <dt>{t('disposals.createdBy')}</dt>
          <dd>{disposal.createdBy ?? none}</dd>
        </div>
        {withCost && (
          <div>
            <dt>{t('disposals.value')}</dt>
            <dd>{money(disposal.value)}</dd>
          </div>
        )}
      </dl>
      <h2 id="lines-title">{t('disposals.linesTitle')}</h2>
      <table aria-labelledby="lines-title">
        <thead>
          <tr>
            <th scope="col">{t('quarantine.product')}</th>
            <th scope="col">{t('quarantine.batch')}</th>
            <th scope="col">{t('disposals.location')}</th>
            <th scope="col" className="number">
              {t('disposals.baseUnits')}
            </th>
            {withCost && (
              <th scope="col" className="number">
                {t('disposals.value')}
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {disposal.lines.map((line) => (
            <tr key={line.lineNo}>
              <td>
                {line.product.brandName} ({line.product.internalCode})
              </td>
              <td>
                {line.lot.batchNo} · {formatExpiry({ date: line.lot.expiryDate, precision: line.lot.expiryPrecision })}
              </td>
              <td>{localName(line.location, language)}</td>
              <td className="number">{line.quantity}</td>
              {withCost && <td className="number">{money(line.value)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      <h2 id="witnesses-title">{t('disposals.witnessesTitle')}</h2>
      <table aria-labelledby="witnesses-title" className="signatures">
        <thead>
          <tr>
            <th scope="col">{t('disposals.name')}</th>
            <th scope="col">{t('disposals.role')}</th>
            <th scope="col">{t('disposals.signature')}</th>
          </tr>
        </thead>
        <tbody>
          {disposal.witnesses.map((witness) => (
            <tr key={witness.name}>
              <td>{witness.name}</td>
              <td>{witness.role}</td>
              <td />
            </tr>
          ))}
        </tbody>
      </table>
    </article>
  );
}
