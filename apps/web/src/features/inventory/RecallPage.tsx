import { formatExpiry, type Recall } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { DetailList, EmptyState, PageContainer, PageHeader, Table, Td, Th } from '../../components/ui/index.js';
import { sectionHeading, textLink } from '../../components/ui/styles.js';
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{ to: '/recalls', label: t('recalls.backToList') }}
          title={<span id="page-title">{t('recalls.recallTitle', { number: recall.number })}</span>}
        />
        <DetailList
          items={[
            {
              label: t('recalls.product'),
              value: `${recall.product.brandName} (${recall.product.internalCode})`,
            },
            { label: t('recalls.reference'), value: recall.reference },
            { label: t('recalls.reason'), value: recall.reason },
            {
              label: t('recalls.date'),
              value: (
                <>
                  <DateText value={recall.createdAt.slice(0, 10)} /> · {recall.createdBy ?? t('common.none')}
                </>
              ),
            },
          ]}
        />
        <h2 id="batches-title" className={sectionHeading}>
          {t('recalls.batchesTitle')}
        </h2>
        <ul
          aria-labelledby="batches-title"
          className="mt-0 mb-6 flex list-none flex-col rounded-lg border border-border bg-surface px-4 shadow-card"
        >
          {recall.batches.map((batch) => (
            <li key={batch.id} className="border-0 border-b border-solid border-border py-2 text-body last:border-b-0">
              <Link to={`/batches/${batch.id}`} className={textLink}>
                {batch.batchNo}
              </Link>{' '}
              · {formatExpiry({ date: batch.expiryDate, precision: batch.expiryPrecision })}
            </li>
          ))}
        </ul>
        {recall.moved.length === 0 ? (
          <>
            <h2 className={sectionHeading}>{t('recalls.movedTitle')}</h2>
            <EmptyState message={t('recalls.nothingMoved')} />
          </>
        ) : (
          <Table caption={t('recalls.movedTitle')}>
            <thead>
              <tr>
                <Th>{t('batches.batchNo')}</Th>
                <Th>{t('transfers.from')}</Th>
                <Th>{t('transfers.to')}</Th>
                <Th numeric>{t('batches.quantity')}</Th>
              </tr>
            </thead>
            <tbody>
              {recall.moved.map((line, index) => (
                <tr key={index}>
                  <Td>{line.batchNo}</Td>
                  <Td>{localName(line.from, i18n.language)}</Td>
                  <Td>{localName(line.to, i18n.language)}</Td>
                  <Td numeric>{line.quantity}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </section>
    </PageContainer>
  );
}
