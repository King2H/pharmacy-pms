import { BATCH_STATUSES, formatExpiry, type BatchQuery } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import {
  ButtonLink,
  EmptyState,
  FilterBar,
  Input,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Th,
} from '../../components/ui/index.js';
import { fieldLabel, fieldStack, textLink } from '../../components/ui/styles.js';
import { useSignedIn } from '../auth/index.js';
import { useBatches } from './queries.js';

const PAGE_SIZE = 50;
const FILTERS = ['all', ...BATCH_STATUSES] as const;

/** Batches (#64): find one by number or product, see whether it may be sold, and open its trace. */
export function BatchesPage() {
  const { t } = useTranslation();
  const { permissions } = useSignedIn();
  const [query, setQuery] = useState<Partial<BatchQuery>>({ status: 'all', page: 1, pageSize: PAGE_SIZE });
  const batches = useBatches(query);
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('batches.title')}</span>}
          actions={
            permissions.includes('batches.block') && <ButtonLink to="/recalls/new">{t('recalls.add')}</ButtonLink>
          }
        />
        <FilterBar role="search" label={t('batches.filters')}>
          <div className={fieldStack}>
            <label htmlFor="batch-search" className={fieldLabel}>
              {t('batches.search')}
            </label>
            <Input
              id="batch-search"
              type="search"
              value={query.search ?? ''}
              onChange={(event) => setQuery((current) => ({ ...current, search: event.target.value, page: 1 }))}
            />
          </div>
          <SelectField
            label={t('batches.status')}
            value={query.status}
            onChange={(event) =>
              setQuery((current) => ({ ...current, status: event.target.value as BatchQuery['status'], page: 1 }))
            }
          >
            {FILTERS.map((status) => (
              <option key={status} value={status}>
                {t(`batches.statuses.${status}`)}
              </option>
            ))}
          </SelectField>
        </FilterBar>
        <QueryState query={batches}>
          {({ batches: list, total }) =>
            list.length === 0 ? (
              <EmptyState message={t('batches.none')} />
            ) : (
              <>
                <Table label={t('batches.title')}>
                  <thead>
                    <tr>
                      <Th>{t('batches.batchNo')}</Th>
                      <Th>{t('batches.product')}</Th>
                      <Th>{t('batches.expiry')}</Th>
                      <Th numeric>{t('batches.onHand')}</Th>
                      <Th>{t('batches.status')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((batch) => (
                      <tr key={batch.id}>
                        <Td>
                          <Link to={`/batches/${batch.id}`} className={textLink}>
                            {batch.batchNo}
                          </Link>
                        </Td>
                        <Td>
                          {batch.product.brandName} ({batch.product.internalCode})
                        </Td>
                        <Td>{formatExpiry({ date: batch.expiryDate, precision: batch.expiryPrecision })}</Td>
                        <Td numeric>{batch.onHand}</Td>
                        <Td>{t(`batches.statuses.${batch.status}`)}</Td>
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
