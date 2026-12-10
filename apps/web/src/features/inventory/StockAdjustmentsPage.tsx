import { ADJUSTMENT_REASONS, Money, type StockAdjustmentQuery } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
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
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('adjustments.title')}</h1>
        {permissions.includes('inventory.adjust') && (
          <Link className="button primary" to="/stock-adjustments/new">
            {t('adjustments.add')}
          </Link>
        )}
      </div>
      <p className="muted">{t('adjustments.explain')}</p>
      <div className="filters" role="search" aria-label={t('adjustments.filters')}>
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
      </div>
      <QueryState query={adjustments}>
        {({ adjustments: list, total }) =>
          list.length === 0 ? (
            <p className="muted">{t('adjustments.none')}</p>
          ) : (
            <>
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('adjustments.number')}</th>
                    <th scope="col">{t('adjustments.date')}</th>
                    <th scope="col">{t('adjustments.reason')}</th>
                    <th scope="col">{t('adjustments.lines')}</th>
                    <th scope="col">{t('adjustments.value')}</th>
                    <th scope="col">{t('adjustments.createdBy')}</th>
                    <th scope="col">{t('adjustments.approvedBy')}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((adjustment) => (
                    <tr key={adjustment.id}>
                      <td>
                        <Link to={`/stock-adjustments/${adjustment.id}`}>{adjustment.number}</Link>
                      </td>
                      <td>
                        <DateText value={adjustment.businessDate} />
                      </td>
                      <td>{t(`adjustments.reasons.${adjustment.reason}`)}</td>
                      <td>{adjustment.lines}</td>
                      <td>{adjustment.value === null ? '—' : Money.of(adjustment.value).format(language)}</td>
                      <td>{adjustment.createdBy ?? t('common.none')}</td>
                      <td>{adjustment.approvedBy ?? t('common.none')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {total > list.length && (
                <p className="muted">{t('adjustments.showing', { shown: list.length, total })}</p>
              )}
            </>
          )
        }
      </QueryState>
    </section>
  );
}
