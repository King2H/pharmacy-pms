import { STOCK_TRANSFER_STATUSES, type StockTransferQuery } from '@pms/shared';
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
import { useStockTransfers } from './queries.js';

const PAGE_SIZE = 50;
const FILTERS = ['all', ...STOCK_TRANSFER_STATUSES] as const;

/** The branch's stock transfers between its locations (#63), newest first. */
export function StockTransfersPage() {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const [query, setQuery] = useState<Partial<StockTransferQuery>>({ status: 'all', page: 1, pageSize: PAGE_SIZE });
  const transfers = useStockTransfers(query);
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('transfers.title')}</span>}
          description={t('transfers.explain')}
          actions={
            permissions.includes('inventory.adjust') && (
              <ButtonLink variant="primary" to="/stock-transfers/new">
                {t('transfers.add')}
              </ButtonLink>
            )
          }
        />
        <FilterBar role="search" label={t('transfers.filters')}>
          <SelectField
            label={t('transfers.status')}
            value={query.status}
            onChange={(event) =>
              setQuery((current) => ({
                ...current,
                status: event.target.value as StockTransferQuery['status'],
                page: 1,
              }))
            }
          >
            {FILTERS.map((status) => (
              <option key={status} value={status}>
                {t(`transfers.statuses.${status}`)}
              </option>
            ))}
          </SelectField>
        </FilterBar>
        <QueryState query={transfers}>
          {({ transfers: list, total }) =>
            list.length === 0 ? (
              <EmptyState message={t('transfers.none')} />
            ) : (
              <>
                <Table label={t('transfers.title')}>
                  <thead>
                    <tr>
                      <Th>{t('transfers.number')}</Th>
                      <Th>{t('transfers.from')}</Th>
                      <Th>{t('transfers.to')}</Th>
                      <Th numeric>{t('transfers.lines')}</Th>
                      <Th>{t('transfers.postedDate')}</Th>
                      <Th>{t('transfers.status')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((transfer) => (
                      <tr key={transfer.id}>
                        <Td>
                          <Link to={`/stock-transfers/${transfer.id}`} className={textLink}>
                            {transfer.number}
                          </Link>
                        </Td>
                        <Td>{localName(transfer.from, i18n.language)}</Td>
                        <Td>{localName(transfer.to, i18n.language)}</Td>
                        <Td numeric>{transfer.lines}</Td>
                        <Td>{transfer.postedDate ? <DateText value={transfer.postedDate} /> : t('common.none')}</Td>
                        <Td>{t(`transfers.statuses.${transfer.status}`)}</Td>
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
