import { STOCK_TRANSFER_STATUSES, type StockTransferQuery } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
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
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('transfers.title')}</h1>
        {permissions.includes('inventory.adjust') && (
          <Link className="button primary" to="/stock-transfers/new">
            {t('transfers.add')}
          </Link>
        )}
      </div>
      <p className="muted">{t('transfers.explain')}</p>
      <div className="filters" role="search" aria-label={t('transfers.filters')}>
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
      </div>
      <QueryState query={transfers}>
        {({ transfers: list, total }) =>
          list.length === 0 ? (
            <p className="muted">{t('transfers.none')}</p>
          ) : (
            <>
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('transfers.number')}</th>
                    <th scope="col">{t('transfers.from')}</th>
                    <th scope="col">{t('transfers.to')}</th>
                    <th scope="col">{t('transfers.lines')}</th>
                    <th scope="col">{t('transfers.postedDate')}</th>
                    <th scope="col">{t('transfers.status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((transfer) => (
                    <tr key={transfer.id}>
                      <td>
                        <Link to={`/stock-transfers/${transfer.id}`}>{transfer.number}</Link>
                      </td>
                      <td>{localName(transfer.from, i18n.language)}</td>
                      <td>{localName(transfer.to, i18n.language)}</td>
                      <td>{transfer.lines}</td>
                      <td>{transfer.postedDate ? <DateText value={transfer.postedDate} /> : t('common.none')}</td>
                      <td>{t(`transfers.statuses.${transfer.status}`)}</td>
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
