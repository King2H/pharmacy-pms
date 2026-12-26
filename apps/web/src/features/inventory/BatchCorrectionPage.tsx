import { formatExpiry, type BatchCorrection } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { DocumentLink } from './DocumentLink.js';
import { useBatchCorrection } from './queries.js';

/** One batch correction (#167): the mistyped and the corrected batch, each linked to its trace, and what moved. */
export function BatchCorrectionPage() {
  const { id = '' } = useParams();
  const correction = useBatchCorrection(id);
  return <QueryState query={correction}>{(c) => <BatchCorrectionView correction={c} />}</QueryState>;
}

function BatchCorrectionView({ correction }: { correction: BatchCorrection }) {
  const { t } = useTranslation();
  const batch = ({ batch }: BatchCorrection['from']) => (
    <>
      <Link to={`/batches/${batch.id}`}>{batch.batchNo}</Link> · {t('batches.expiry')}{' '}
      {formatExpiry({ date: batch.expiryDate, precision: batch.expiryPrecision })}
    </>
  );
  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to={`/batches/${correction.to.batch.id}`}>{t('batchCorrection.toBatch')}</Link>
      </p>
      <h1 id="page-title">{t('batchCorrection.title', { number: correction.number })}</h1>
      <p className="muted">{t('batchCorrection.pageExplain')}</p>
      <dl className="details">
        <div>
          <dt>{t('batches.product')}</dt>
          <dd>
            {correction.product.brandName} ({correction.product.internalCode})
          </dd>
        </div>
        <div>
          <dt>{t('batchCorrection.from')}</dt>
          <dd>{batch(correction.from)}</dd>
        </div>
        <div>
          <dt>{t('batchCorrection.to')}</dt>
          <dd>{batch(correction.to)}</dd>
        </div>
        <div>
          <dt>{t('batchCorrection.document')}</dt>
          <dd>
            <DocumentLink document={{ ...correction.document, party: null }} />
          </dd>
        </div>
        <div>
          <dt>{t('batchCorrection.moved')}</dt>
          <dd>{correction.baseQuantity}</dd>
        </div>
        <div>
          <dt>{t('batchCorrection.reason')}</dt>
          <dd>{correction.reason}</dd>
        </div>
        <div>
          <dt>{t('batchCorrection.by')}</dt>
          <dd>
            <DateText value={correction.businessDate} /> · {correction.createdBy?.name ?? t('common.none')}
          </dd>
        </div>
      </dl>
    </section>
  );
}
