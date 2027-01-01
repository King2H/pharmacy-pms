import { STOCK_COUNT_STATUSES, type StockCountQuery, type StockCountSummary } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import {
  ButtonLink,
  EmptyState,
  FilterBar,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Th,
} from '../../components/ui/index.js';
import { textLink } from '../../components/ui/styles.js';
import { useSignedIn } from '../auth/index.js';
import { localName } from '../catalogue/index.js';
import { useStockCounts } from './queries.js';

const PAGE_SIZE = 50;
const FILTERS = ['all', ...STOCK_COUNT_STATUSES] as const;

/** What a count covers, in a few words: its location, and a category or how many products. */
export function useCountScope() {
  const { t, i18n } = useTranslation();
  return (count: StockCountSummary) =>
    [
      count.location ? localName(count.location, i18n.language) : t('counts.allLocations'),
      count.category
        ? localName(count.category, i18n.language)
        : count.products > 0
          ? t('counts.chosenCount', { count: count.products })
          : t('counts.allProducts'),
    ].join(' · ');
}

/** The branch's stock counts (#66), newest first. */
export function StockCountsPage() {
  const { t } = useTranslation();
  const { permissions } = useSignedIn();
  const [query, setQuery] = useState<Partial<StockCountQuery>>({ status: 'all', page: 1, pageSize: PAGE_SIZE });
  const counts = useStockCounts(query);
  const scope = useCountScope();
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('counts.title')}</span>}
          description={t('counts.explain')}
          actions={
            permissions.includes('inventory.adjust') && (
              <ButtonLink variant="primary" to="/stock-counts/new">
                {t('counts.add')}
              </ButtonLink>
            )
          }
        />
        <FilterBar role="search" label={t('counts.filters')}>
          <SelectField
            label={t('counts.status')}
            value={query.status}
            onChange={(event) =>
              setQuery((current) => ({ ...current, status: event.target.value as StockCountQuery['status'], page: 1 }))
            }
          >
            {FILTERS.map((status) => (
              <option key={status} value={status}>
                {t(`counts.statuses.${status}`)}
              </option>
            ))}
          </SelectField>
        </FilterBar>
        <QueryState query={counts}>
          {({ counts: list, total }) =>
            list.length === 0 ? (
              <EmptyState message={t('counts.none')} />
            ) : (
              <>
                <Table label={t('counts.title')}>
                  <thead>
                    <tr>
                      <Th>{t('counts.number')}</Th>
                      <Th>{t('counts.status')}</Th>
                      <Th>{t('counts.kind')}</Th>
                      <Th>{t('counts.scope')}</Th>
                      <Th>{t('counts.progress')}</Th>
                      <Th>{t('counts.startedBy')}</Th>
                      <Th>{t('counts.startedAt')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((count) => (
                      <tr key={count.id}>
                        <Td>
                          <Link to={`/stock-counts/${count.id}`} className={textLink}>
                            {count.number}
                          </Link>
                        </Td>
                        <Td>{t(`counts.statuses.${count.status}`)}</Td>
                        <Td>{t(`counts.kinds.${count.kind}`)}</Td>
                        <Td>{scope(count)}</Td>
                        <Td>{t('counts.countedOf', { counted: count.counted, lines: count.lines })}</Td>
                        <Td>{count.createdBy ?? t('common.none')}</Td>
                        <Td>
                          <DateText value={count.createdAt.slice(0, 10)} />
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                {total > list.length && (
                  <p className="mt-0 mb-4 text-body text-text-muted">
                    {t('counts.showing', { shown: list.length, total })}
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
