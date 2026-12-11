import { STOCK_COUNT_STATUSES, type StockCountQuery, type StockCountSummary } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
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
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('counts.title')}</h1>
        {permissions.includes('inventory.adjust') && (
          <Link className="button primary" to="/stock-counts/new">
            {t('counts.add')}
          </Link>
        )}
      </div>
      <p className="muted">{t('counts.explain')}</p>
      <div className="filters" role="search" aria-label={t('counts.filters')}>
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
      </div>
      <QueryState query={counts}>
        {({ counts: list, total }) =>
          list.length === 0 ? (
            <p className="muted">{t('counts.none')}</p>
          ) : (
            <>
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('counts.number')}</th>
                    <th scope="col">{t('counts.status')}</th>
                    <th scope="col">{t('counts.kind')}</th>
                    <th scope="col">{t('counts.scope')}</th>
                    <th scope="col">{t('counts.progress')}</th>
                    <th scope="col">{t('counts.startedBy')}</th>
                    <th scope="col">{t('counts.startedAt')}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((count) => (
                    <tr key={count.id}>
                      <td>
                        <Link to={`/stock-counts/${count.id}`}>{count.number}</Link>
                      </td>
                      <td>{t(`counts.statuses.${count.status}`)}</td>
                      <td>{t(`counts.kinds.${count.kind}`)}</td>
                      <td>{scope(count)}</td>
                      <td>{t('counts.countedOf', { counted: count.counted, lines: count.lines })}</td>
                      <td>{count.createdBy ?? t('common.none')}</td>
                      <td>
                        <DateText value={count.createdAt.slice(0, 10)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {total > list.length && <p className="muted">{t('counts.showing', { shown: list.length, total })}</p>}
            </>
          )
        }
      </QueryState>
    </section>
  );
}
