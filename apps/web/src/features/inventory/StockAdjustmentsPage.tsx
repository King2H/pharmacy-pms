import { ADJUSTMENT_REASONS, Money, type StockAdjustmentQuery } from '@pms/shared';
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
import { useStockAdjustments } from './queries.js';

const PAGE_SIZE = 50;
const FILTERS = ['all', ...ADJUSTMENT_REASONS] as const;

/** The branch's stock adjustments (#65), newest first; values only for those who see costs. */
export function StockAdjustmentsPage() {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const [query, setQuery] = useState<Partial<StockAdjustmentQuery>>({ reason: 'all', page: 1, pageSize: PAGE_SIZE });
  const adjustments = useStockAdjustments(query);
  const language = i18n.language === 'am' ? 'am' : 'en';
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('adjustments.title')}</span>}
          description={t('adjustments.explain')}
          actions={
            permissions.includes('inventory.adjust') && (
              <ButtonLink variant="primary" to="/stock-adjustments/new">
                {t('adjustments.add')}
              </ButtonLink>
            )
          }
        />
        <FilterBar role="search" label={t('adjustments.filters')}>
          <SelectField
            label={t('adjustments.reason')}
            value={query.reason}
            onChange={(event) =>
              setQuery((current) => ({
                ...current,
                reason: event.target.value as StockAdjustmentQuery['reason'],
                page: 1,
              }))
            }
          >
            {FILTERS.map((reason) => (
              <option key={reason} value={reason}>
                {t(`adjustments.reasons.${reason}`)}
              </option>
            ))}
          </SelectField>
        </FilterBar>
        <QueryState query={adjustments}>
          {({ adjustments: list, total }) =>
            list.length === 0 ? (
              <EmptyState message={t('adjustments.none')} />
            ) : (
              <>
                <Table label={t('adjustments.title')}>
                  <thead>
                    <tr>
                      <Th>{t('adjustments.number')}</Th>
                      <Th>{t('adjustments.date')}</Th>
                      <Th>{t('adjustments.reason')}</Th>
                      <Th numeric>{t('adjustments.lines')}</Th>
                      <Th numeric>{t('adjustments.value')}</Th>
                      <Th>{t('adjustments.createdBy')}</Th>
                      <Th>{t('adjustments.approvedBy')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((adjustment) => (
                      <tr key={adjustment.id}>
                        <Td>
                          <Link to={`/stock-adjustments/${adjustment.id}`} className={textLink}>
                            {adjustment.number}
                          </Link>
                        </Td>
                        <Td>
                          <DateText value={adjustment.businessDate} />
                        </Td>
                        <Td>{t(`adjustments.reasons.${adjustment.reason}`)}</Td>
                        <Td numeric>{adjustment.lines}</Td>
                        <Td numeric>{adjustment.value === null ? '—' : Money.of(adjustment.value).format(language)}</Td>
                        <Td>{adjustment.createdBy ?? t('common.none')}</Td>
                        <Td>{adjustment.approvedBy ?? t('common.none')}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                {total > list.length && (
                  <p className="mt-0 mb-4 text-body text-text-muted">
                    {t('adjustments.showing', { shown: list.length, total })}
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
