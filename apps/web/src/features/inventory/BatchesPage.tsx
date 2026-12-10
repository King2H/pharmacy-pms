import { BATCH_STATUSES, formatExpiry, type BatchQuery } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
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
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('batches.title')}</h1>
        {permissions.includes('batches.block') && (
          <Link className="button" to="/recalls/new">
            {t('recalls.add')}
          </Link>
        )}
      </div>
      <div className="filters" role="search" aria-label={t('batches.filters')}>
        <div className="field">
          <label htmlFor="batch-search">{t('batches.search')}</label>
          <input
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
      </div>
      <QueryState query={batches}>
        {({ batches: list, total }) =>
          list.length === 0 ? (
            <p className="muted">{t('batches.none')}</p>
          ) : (
            <>
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('batches.batchNo')}</th>
                    <th scope="col">{t('batches.product')}</th>
                    <th scope="col">{t('batches.expiry')}</th>
                    <th scope="col">{t('batches.onHand')}</th>
                    <th scope="col">{t('batches.status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((batch) => (
                    <tr key={batch.id}>
                      <td>
                        <Link to={`/batches/${batch.id}`}>{batch.batchNo}</Link>
                      </td>
                      <td>
                        {batch.product.brandName} ({batch.product.internalCode})
                      </td>
                      <td>{formatExpiry({ date: batch.expiryDate, precision: batch.expiryPrecision })}</td>
                      <td>{batch.onHand}</td>
                      <td>{t(`batches.statuses.${batch.status}`)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {total > list.length && <p className="muted">{t('transfers.showing', { shown: list.length, total })}</p>}
            </>
          )
        }
      </QueryState>
    </section>
  );
}
