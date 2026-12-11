import type { ShiftQuery } from '@pms/shared';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { useShifts } from './queries.js';
import { useBirr } from './ShiftDetails.js';

const PAGE_SIZE = 50;
/** Results follow the typing after this pause. */
const TYPING_PAUSE_MS = 250;

/**
 * Shift reports (#86), newest first: found by part of the shift number or the cashier's name. A cashier sees only
 * their own shifts; a manager or auditor every shift of the branch.
 */
export function ShiftsPage() {
  const { t } = useTranslation();
  const birr = useBirr();
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const [searchText, setSearchText] = useState(search);
  const [query, setQuery] = useState<Partial<ShiftQuery>>({ status: 'all', page: 1, pageSize: PAGE_SIZE });
  const shifts = useShifts({ ...query, search: search || undefined });

  useEffect(() => {
    const timer = setTimeout(() => {
      const trimmed = searchText.trim();
      if (trimmed === search) return;
      setParams(trimmed ? { q: trimmed } : {}, { replace: true });
      setQuery((current) => ({ ...current, page: 1 }));
    }, TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  });

  return (
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('shifts.listTitle')}</h1>
      </div>
      <div className="filters" role="search" aria-label={t('shifts.filters')}>
        <div className="field">
          <label htmlFor="shift-search">{t('shifts.search')}</label>
          <input
            id="shift-search"
            type="search"
            autoFocus
            autoComplete="off"
            value={searchText}
            aria-describedby="shift-search-hint"
            onChange={(event) => setSearchText(event.target.value)}
          />
          <p id="shift-search-hint" className="field-hint">
            {t('shifts.searchHint')}
          </p>
        </div>
        <SelectField
          label={t('shifts.status')}
          value={query.status}
          onChange={(event) =>
            setQuery((current) => ({ ...current, status: event.target.value as ShiftQuery['status'], page: 1 }))
          }
        >
          <option value="all">{t('products.statuses.all')}</option>
          <option value="open">{t('shifts.statuses.open')}</option>
          <option value="closed">{t('shifts.statuses.closed')}</option>
        </SelectField>
      </div>
      <QueryState query={shifts}>
        {({ shifts: list, total }) => {
          const page = query.page ?? 1;
          const first = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
          const last = Math.min(page * PAGE_SIZE, total);
          return (
            <>
              <p role="status">{t('shifts.showing', { first, last, total })}</p>
              {list.length > 0 && (
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{t('shifts.number')}</th>
                      <th scope="col">{t('shifts.businessDate')}</th>
                      <th scope="col">{t('shifts.cashier')}</th>
                      <th scope="col">{t('shifts.drawer')}</th>
                      <th scope="col">{t('shifts.status')}</th>
                      <th scope="col" className="number">
                        {t('shifts.countedCash')}
                      </th>
                      <th scope="col" className="number">
                        {t('shifts.variance')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((shift) => (
                      <tr key={shift.id}>
                        <td>
                          <Link to={`/shifts/${shift.id}`}>{shift.number}</Link>
                        </td>
                        <td>
                          <DateText value={shift.businessDate} />
                        </td>
                        <td>{shift.user.name}</td>
                        <td>{shift.drawer.name}</td>
                        <td>{t(`shifts.statuses.${shift.status}`)}</td>
                        <td className="number">{shift.countedCash ? birr(shift.countedCash) : t('common.none')}</td>
                        <td className="number">{shift.variance ? birr(shift.variance) : t('common.none')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <nav className="pager" aria-label={t('products.pages')}>
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setQuery((current) => ({ ...current, page: page - 1 }))}
                >
                  {t('products.previous')}
                </button>
                <button
                  type="button"
                  disabled={last >= total}
                  onClick={() => setQuery((current) => ({ ...current, page: page + 1 }))}
                >
                  {t('products.next')}
                </button>
              </nav>
            </>
          );
        }}
      </QueryState>
    </section>
  );
}
