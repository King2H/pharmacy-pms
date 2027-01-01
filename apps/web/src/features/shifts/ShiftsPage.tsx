import type { ShiftQuery } from '@pms/shared';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { useShifts } from './queries.js';
import { useBirr } from './ShiftDetails.js';
import { Button, FilterBar, Input, PageContainer, PageHeader, Table, Td, Th } from '../../components/ui/index.js';
import { fieldHint, fieldLabel, fieldStack, textLink } from '../../components/ui/styles.js';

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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader title={<span id="page-title">{t('shifts.listTitle')}</span>} />
        <FilterBar align="labels" role="search" label={t('shifts.filters')}>
          <div className={fieldStack}>
            <label htmlFor="shift-search" className={fieldLabel}>
              {t('shifts.search')}
            </label>
            <Input
              id="shift-search"
              type="search"
              autoFocus
              autoComplete="off"
              value={searchText}
              aria-describedby="shift-search-hint"
              onChange={(event) => setSearchText(event.target.value)}
            />
            <p id="shift-search-hint" className={`${fieldHint} m-0`}>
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
        </FilterBar>
        <QueryState query={shifts}>
          {({ shifts: list, total }) => {
            const page = query.page ?? 1;
            const first = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
            const last = Math.min(page * PAGE_SIZE, total);
            return (
              <>
                <p role="status" className="mt-0 mb-4 text-body text-text-muted">
                  {t('shifts.showing', { first, last, total })}
                </p>
                {list.length > 0 && (
                  <Table label={t('shifts.listTitle')}>
                    <thead>
                      <tr>
                        <Th>{t('shifts.number')}</Th>
                        <Th>{t('shifts.businessDate')}</Th>
                        <Th>{t('shifts.cashier')}</Th>
                        <Th>{t('shifts.drawer')}</Th>
                        <Th>{t('shifts.status')}</Th>
                        <Th numeric>{t('shifts.countedCash')}</Th>
                        <Th numeric>{t('shifts.variance')}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((shift) => (
                        <tr key={shift.id}>
                          <Td>
                            <Link to={`/shifts/${shift.id}`} className={textLink}>
                              {shift.number}
                            </Link>
                          </Td>
                          <Td>
                            <DateText value={shift.businessDate} />
                          </Td>
                          <Td>{shift.user.name}</Td>
                          <Td>{shift.drawer.name}</Td>
                          <Td>{t(`shifts.statuses.${shift.status}`)}</Td>
                          <Td numeric>{shift.countedCash ? birr(shift.countedCash) : t('common.none')}</Td>
                          <Td numeric>{shift.variance ? birr(shift.variance) : t('common.none')}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                )}
                <nav className="flex flex-wrap items-center gap-2" aria-label={t('products.pages')}>
                  <Button disabled={page <= 1} onClick={() => setQuery((current) => ({ ...current, page: page - 1 }))}>
                    {t('products.previous')}
                  </Button>
                  <Button
                    disabled={last >= total}
                    onClick={() => setQuery((current) => ({ ...current, page: page + 1 }))}
                  >
                    {t('products.next')}
                  </Button>
                </nav>
              </>
            );
          }}
        </QueryState>
      </section>
    </PageContainer>
  );
}
