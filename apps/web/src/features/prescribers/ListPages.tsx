import type { FacilityQuery } from '@pms/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { SelectField } from '../../components/SelectField.js';
import { QueryState } from '../../components/QueryState.js';
import { useSignedIn } from '../auth/index.js';
import { useFacilities, usePrescribers } from './queries.js';

const PAGE_SIZE = 50;
/** Results follow the typing after this pause. */
const TYPING_PAUSE_MS = 250;

type Status = FacilityQuery['status'];

/** The search kept in the address (`q`, so Back returns to it), the status and the page of a list. */
function useListSearch() {
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const [searchText, setSearchText] = useState(search);
  const [status, setStatus] = useState<Status>('active');
  const [page, setPage] = useState(1);
  useEffect(() => {
    const timer = setTimeout(() => {
      const trimmed = searchText.trim();
      if (trimmed === search) return;
      setParams(trimmed ? { q: trimmed } : {}, { replace: true });
      setPage(1);
    }, TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  });
  return {
    query: { search: search || undefined, status, page, pageSize: PAGE_SIZE },
    searchText,
    setSearchText,
    setStatus: (next: Status) => {
      setStatus(next);
      setPage(1);
    },
    setPage,
  };
}

/** The count, the table and the pager both lists share. */
function ListFrame({
  list,
  total,
  children,
}: {
  list: ReturnType<typeof useListSearch>;
  total: number;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const page = list.query.page;
  const first = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const last = Math.min(page * PAGE_SIZE, total);
  return (
    <>
      <p role="status">{t('patients.showing', { first, last, total })}</p>
      {total > 0 && children}
      <nav className="pager" aria-label={t('products.pages')}>
        <button type="button" disabled={page <= 1} onClick={() => list.setPage(page - 1)}>
          {t('products.previous')}
        </button>
        <button type="button" disabled={last >= total} onClick={() => list.setPage(page + 1)}>
          {t('products.next')}
        </button>
      </nav>
    </>
  );
}

/** The title, add link, search box and status filter both lists share. */
function ListHead({ name, list }: { name: 'facilities' | 'prescribers'; list: ReturnType<typeof useListSearch> }) {
  const { t } = useTranslation();
  const { permissions } = useSignedIn();
  return (
    <>
      <div className="page-head">
        <h1 id="page-title">{t(`${name}.title`)}</h1>
        {permissions.includes('patients.manage') && (
          <Link className="button primary" to={`/${name}/new`}>
            {t(`${name}.add`)}
          </Link>
        )}
      </div>
      <div className="filters" role="search" aria-label={t(`${name}.filters`)}>
        <div className="field">
          <label htmlFor={`${name}-search`}>{t('patients.search')}</label>
          <input
            id={`${name}-search`}
            type="search"
            autoFocus
            autoComplete="off"
            value={list.searchText}
            aria-describedby={`${name}-search-hint`}
            onChange={(event) => list.setSearchText(event.target.value)}
          />
          <p id={`${name}-search-hint`} className="field-hint">
            {t(`${name}.searchHint`)}
          </p>
        </div>
        <SelectField
          label={t('products.status')}
          value={list.query.status}
          onChange={(event) => list.setStatus(event.target.value as Status)}
        >
          <option value="active">{t('products.statuses.active')}</option>
          <option value="inactive">{t('products.statuses.inactive')}</option>
          <option value="all">{t('products.statuses.all')}</option>
        </SelectField>
      </div>
    </>
  );
}

/** Health facilities (#110): found by part of the name or town, never listed whole. */
export function FacilitiesPage() {
  const { t } = useTranslation();
  const canManage = useSignedIn().permissions.includes('patients.manage');
  const list = useListSearch();
  const facilities = useFacilities(list.query);
  return (
    <section aria-labelledby="page-title">
      <ListHead name="facilities" list={list} />
      <QueryState query={facilities}>
        {({ facilities: rows, total }) => (
          <ListFrame list={list} total={total}>
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('facilities.name')}</th>
                  <th scope="col">{t('facilities.kind')}</th>
                  <th scope="col">{t('facilities.town')}</th>
                  <th scope="col">{t('facilities.phone')}</th>
                  <th scope="col">{t('admin.active')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((facility) => (
                  <tr key={facility.id}>
                    <td>
                      {canManage ? <Link to={`/facilities/${facility.id}/edit`}>{facility.name}</Link> : facility.name}
                    </td>
                    <td>{t(`facilities.kinds.${facility.kind}`)}</td>
                    <td>{facility.town ?? t('common.none')}</td>
                    <td>{facility.phone ?? t('common.none')}</td>
                    <td>{facility.isActive ? t('common.yes') : t('common.no')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ListFrame>
        )}
      </QueryState>
    </section>
  );
}

/** Prescribers (#110): found by part of their name or licence number, or their facility's name. */
export function PrescribersPage() {
  const { t } = useTranslation();
  const canManage = useSignedIn().permissions.includes('patients.manage');
  const list = useListSearch();
  const prescribers = usePrescribers(list.query);
  return (
    <section aria-labelledby="page-title">
      <ListHead name="prescribers" list={list} />
      <QueryState query={prescribers}>
        {({ prescribers: rows, total }) => (
          <ListFrame list={list} total={total}>
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('prescribers.fullName')}</th>
                  <th scope="col">{t('prescribers.profession')}</th>
                  <th scope="col">{t('prescribers.licenceNumber')}</th>
                  <th scope="col">{t('prescribers.facility')}</th>
                  <th scope="col">{t('admin.active')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((prescriber) => (
                  <tr key={prescriber.id}>
                    <td>
                      {canManage ? (
                        <Link to={`/prescribers/${prescriber.id}/edit`}>{prescriber.fullName}</Link>
                      ) : (
                        prescriber.fullName
                      )}
                    </td>
                    <td>{t(`prescribers.professions.${prescriber.profession}`)}</td>
                    <td>{prescriber.licenceNumber ?? t('common.none')}</td>
                    <td>{prescriber.facility?.name ?? t('common.none')}</td>
                    <td>{prescriber.isActive ? t('common.yes') : t('common.no')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ListFrame>
        )}
      </QueryState>
    </section>
  );
}
