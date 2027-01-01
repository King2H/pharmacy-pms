import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { ButtonLink, EmptyState, PageContainer, PageHeader, Table, Td, Th } from '../../components/ui/index.js';
import { textLink } from '../../components/ui/styles.js';
import { useSignedIn } from '../auth/index.js';
import { useRecalls } from './queries.js';

/** Batch recalls (#64), newest first. */
export function RecallsPage() {
  const { t } = useTranslation();
  const { permissions } = useSignedIn();
  const [page] = useState(1);
  const recalls = useRecalls({ page, pageSize: 50 });
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('recalls.title')}</span>}
          description={t('recalls.explain')}
          actions={
            permissions.includes('batches.block') && (
              <ButtonLink variant="primary" to="/recalls/new">
                {t('recalls.add')}
              </ButtonLink>
            )
          }
        />
        <QueryState query={recalls}>
          {({ recalls: list, total }) =>
            list.length === 0 ? (
              <EmptyState message={t('recalls.none')} />
            ) : (
              <>
                <Table label={t('recalls.title')}>
                  <thead>
                    <tr>
                      <Th>{t('recalls.number')}</Th>
                      <Th>{t('recalls.date')}</Th>
                      <Th>{t('recalls.product')}</Th>
                      <Th>{t('recalls.reference')}</Th>
                      <Th numeric>{t('recalls.batches')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((recall) => (
                      <tr key={recall.id}>
                        <Td>
                          <Link to={`/recalls/${recall.id}`} className={textLink}>
                            {recall.number}
                          </Link>
                        </Td>
                        <Td>
                          <DateText value={recall.createdAt.slice(0, 10)} />
                        </Td>
                        <Td>
                          {recall.product.brandName} ({recall.product.internalCode})
                        </Td>
                        <Td>{recall.reference}</Td>
                        <Td numeric>{recall.batches}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                {total > list.length && (
                  <p className="mt-0 mb-4 text-body text-text-muted">
                    {t('transfers.showing', { shown: list.length, total })}
                  </p>
                )}
              </>
            )
          }
        </QueryState>
      </section>
    </PageContainer>
  );
}
