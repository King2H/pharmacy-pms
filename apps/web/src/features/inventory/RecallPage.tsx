import { formatExpiry, type Recall } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { localName } from '../catalogue/index.js';
import { useRecall } from './queries.js';

/** One recall (#64): its batches, each linked to its trace, and what it moved to Quarantine. */
export function RecallPage() {
  const { id = '' } = useParams();
  const recall = useRecall(id);
  return <QueryState query={recall}>{(r) => <RecallView recall={r} />}</QueryState>;
}

function RecallView({ recall }: { recall: Recall }) {
  const { t, i18n } = useTranslation();
  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to="/recalls">{t('recalls.backToList')}</Link>
      </p>
      <h1 id="page-title">{t('recalls.recallTitle', { number: recall.number })}</h1>
      <dl className="details">
        <div>
          <dt>{t('recalls.product')}</dt>
          <dd>
            {recall.product.brandName} ({recall.product.internalCode})
          </dd>
        </div>
        <div>
          <dt>{t('recalls.reference')}</dt>
          <dd>{recall.reference}</dd>
        </div>
        <div>
          <dt>{t('recalls.reason')}</dt>
          <dd>{recall.reason}</dd>
        </div>
        <div>
          <dt>{t('recalls.date')}</dt>
          <dd>
            <DateText value={recall.createdAt.slice(0, 10)} /> · {recall.createdBy ?? t('common.none')}
          </dd>
        </div>
      </dl>
      <h2 id="batches-title">{t('recalls.batchesTitle')}</h2>
      <ul aria-labelledby="batches-title">
        {recall.batches.map((batch) => (
          <li key={batch.id}>
            <Link to={`/batches/${batch.id}`}>{batch.batchNo}</Link> ·{' '}
            {formatExpiry({ date: batch.expiryDate, precision: batch.expiryPrecision })}
          </li>
        ))}
      </ul>
      <h2 id="moved-title">{t('recalls.movedTitle')}</h2>
      {recall.moved.length === 0 ? (
        <p className="muted">{t('recalls.nothingMoved')}</p>
      ) : (
        <table aria-labelledby="moved-title">
          <thead>
            <tr>
              <th scope="col">{t('batches.batchNo')}</th>
              <th scope="col">{t('transfers.from')}</th>
              <th scope="col">{t('transfers.to')}</th>
              <th scope="col">{t('batches.quantity')}</th>
            </tr>
          </thead>
          <tbody>
            {recall.moved.map((line, index) => (
              <tr key={index}>
                <td>{line.batchNo}</td>
                <td>{localName(line.from, i18n.language)}</td>
                <td>{localName(line.to, i18n.language)}</td>
                <td>{line.quantity}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
