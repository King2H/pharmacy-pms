import { formatExpiry, type BatchCorrection } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { DetailList, PageContainer, PageHeader } from '../../components/ui/index.js';
import { textLink } from '../../components/ui/styles.js';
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
      <Link to={`/batches/${batch.id}`} className={textLink}>
        {batch.batchNo}
      </Link>{' '}
      · {t('batches.expiry')} {formatExpiry({ date: batch.expiryDate, precision: batch.expiryPrecision })}
    </>
  );
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{ to: `/batches/${correction.to.batch.id}`, label: t('batchCorrection.toBatch') }}
          title={<span id="page-title">{t('batchCorrection.title', { number: correction.number })}</span>}
          description={t('batchCorrection.pageExplain')}
        />
        <DetailList
          items={[
            {
              label: t('batches.product'),
              value: `${correction.product.brandName} (${correction.product.internalCode})`,
            },
            { label: t('batchCorrection.from'), value: batch(correction.from) },
            { label: t('batchCorrection.to'), value: batch(correction.to) },
            {
              label: t('batchCorrection.document'),
              value: <DocumentLink document={{ ...correction.document, party: null }} />,
            },
            { label: t('batchCorrection.moved'), value: correction.baseQuantity },
            { label: t('batchCorrection.reason'), value: correction.reason },
            {
              label: t('batchCorrection.by'),
              value: (
                <>
                  <DateText value={correction.businessDate} /> · {correction.createdBy?.name ?? t('common.none')}
                </>
              ),
            },
          ]}
        />
      </section>
    </PageContainer>
  );
}
