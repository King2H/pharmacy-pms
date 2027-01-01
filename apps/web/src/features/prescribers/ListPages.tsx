import type { FacilityQuery } from '@pms/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { SelectField } from '../../components/SelectField.js';
import { QueryState } from '../../components/QueryState.js';
import {
  Button,
  ButtonLink,
  FilterBar,
  Input,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Th,
} from '../../components/ui/index.js';
import { fieldHint, fieldLabel, fieldStack, textLink } from '../../components/ui/styles.js';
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
      <p role="status" className="mt-0 mb-4 text-body text-text-muted">
        {t('patients.showing', { first, last, total })}
      </p>
      {total > 0 && children}
      <nav className="flex flex-wrap items-center gap-2" aria-label={t('products.pages')}>
        <Button disabled={page <= 1} onClick={() => list.setPage(page - 1)}>
          {t('products.previous')}
        </Button>
        <Button disabled={last >= total} onClick={() => list.setPage(page + 1)}>
          {t('products.next')}
        </Button>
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
      <PageHeader
        title={<span id="page-title">{t(`${name}.title`)}</span>}
        actions={
          permissions.includes('patients.manage') && (
            <ButtonLink variant="primary" to={`/${name}/new`}>
              {t(`${name}.add`)}
            </ButtonLink>
          )
        }
      />
      <FilterBar align="labels" role="search" label={t(`${name}.filters`)}>
        <div className={fieldStack}>
          <label htmlFor={`${name}-search`} className={fieldLabel}>
            {t('patients.search')}
          </label>
          <Input
            id={`${name}-search`}
            type="search"
            autoFocus
            autoComplete="off"
            value={list.searchText}
            aria-describedby={`${name}-search-hint`}
            onChange={(event) => list.setSearchText(event.target.value)}
          />
          <p id={`${name}-search-hint`} className={fieldHint}>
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
      </FilterBar>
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <ListHead name="facilities" list={list} />
        <QueryState query={facilities}>
          {({ facilities: rows, total }) => (
            <ListFrame list={list} total={total}>
              <Table label={t('facilities.title')}>
                <thead>
                  <tr>
                    <Th>{t('facilities.name')}</Th>
                    <Th>{t('facilities.kind')}</Th>
                    <Th>{t('facilities.town')}</Th>
                    <Th>{t('facilities.phone')}</Th>
                    <Th>{t('admin.active')}</Th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((facility) => (
                    <tr key={facility.id}>
                      <Td>
                        {canManage ? (
                          <Link to={`/facilities/${facility.id}/edit`} className={textLink}>
                            {facility.name}
                          </Link>
                        ) : (
                          facility.name
                        )}
                      </Td>
                      <Td>{t(`facilities.kinds.${facility.kind}`)}</Td>
                      <Td>{facility.town ?? t('common.none')}</Td>
                      <Td>{facility.phone ?? t('common.none')}</Td>
                      <Td>{facility.isActive ? t('common.yes') : t('common.no')}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </ListFrame>
          )}
        </QueryState>
      </section>
    </PageContainer>
  );
}

/** Prescribers (#110): found by part of their name or licence number, or their facility's name. */
export function PrescribersPage() {
  const { t } = useTranslation();
  const canManage = useSignedIn().permissions.includes('patients.manage');
  const list = useListSearch();
  const prescribers = usePrescribers(list.query);
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <ListHead name="prescribers" list={list} />
        <QueryState query={prescribers}>
          {({ prescribers: rows, total }) => (
            <ListFrame list={list} total={total}>
              <Table label={t('prescribers.title')}>
                <thead>
                  <tr>
                    <Th>{t('prescribers.fullName')}</Th>
                    <Th>{t('prescribers.profession')}</Th>
                    <Th>{t('prescribers.licenceNumber')}</Th>
                    <Th>{t('prescribers.facility')}</Th>
                    <Th>{t('admin.active')}</Th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((prescriber) => (
                    <tr key={prescriber.id}>
                      <Td>
                        {canManage ? (
                          <Link to={`/prescribers/${prescriber.id}/edit`} className={textLink}>
                            {prescriber.fullName}
                          </Link>
                        ) : (
                          prescriber.fullName
                        )}
                      </Td>
                      <Td>{t(`prescribers.professions.${prescriber.profession}`)}</Td>
                      <Td>{prescriber.licenceNumber ?? t('common.none')}</Td>
                      <Td>{prescriber.facility?.name ?? t('common.none')}</Td>
                      <Td>{prescriber.isActive ? t('common.yes') : t('common.no')}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </ListFrame>
          )}
        </QueryState>
      </section>
    </PageContainer>
  );
}
