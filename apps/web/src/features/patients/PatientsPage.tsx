import { ageOn, type PatientQuery } from '@pms/shared';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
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
import { today } from '../../lib/dates.js';
import { useSignedIn } from '../auth/index.js';
import { usePatients } from './queries.js';

const PAGE_SIZE = 50;
/** Results follow the typing after this pause. */
const TYPING_PAUSE_MS = 250;

/**
 * Patients (#109, FR-RX-1): found by part of the name, number, phone or ID number, a page at a time, never listed
 * whole. Pharmacists and druggists register and correct them; an auditor reads them. The search is kept in the
 * address, so Back returns to it.
 */
export function PatientsPage() {
  const { t } = useTranslation();
  const { permissions } = useSignedIn();
  const canManage = permissions.includes('patients.manage');
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const [searchText, setSearchText] = useState(search);
  const [query, setQuery] = useState<Partial<PatientQuery>>({ status: 'active', page: 1, pageSize: PAGE_SIZE });
  const patients = usePatients({ ...query, search: search || undefined });
  const now = today();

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
        <PageHeader
          title={<span id="page-title">{t('patients.title')}</span>}
          actions={
            canManage && (
              <ButtonLink variant="primary" to="/patients/new">
                {t('patients.add')}
              </ButtonLink>
            )
          }
        />
        <FilterBar align="labels" role="search" label={t('patients.filters')}>
          <div className={fieldStack}>
            <label htmlFor="patient-search" className={fieldLabel}>
              {t('patients.search')}
            </label>
            <Input
              id="patient-search"
              type="search"
              autoFocus
              autoComplete="off"
              value={searchText}
              aria-describedby="patient-search-hint"
              onChange={(event) => setSearchText(event.target.value)}
            />
            <p id="patient-search-hint" className={fieldHint}>
              {t('patients.searchHint')}
            </p>
          </div>
          <SelectField
            label={t('products.status')}
            value={query.status}
            onChange={(event) =>
              setQuery((current) => ({ ...current, status: event.target.value as PatientQuery['status'], page: 1 }))
            }
          >
            <option value="active">{t('products.statuses.active')}</option>
            <option value="inactive">{t('products.statuses.inactive')}</option>
            <option value="all">{t('products.statuses.all')}</option>
          </SelectField>
        </FilterBar>
        <QueryState query={patients}>
          {({ patients: list, total }) => {
            const page = query.page ?? 1;
            const first = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
            const last = Math.min(page * PAGE_SIZE, total);
            return (
              <>
                <p role="status" className="mt-0 mb-4 text-body text-text-muted">
                  {t('patients.showing', { first, last, total })}
                </p>
                {list.length > 0 && (
                  <Table label={t('patients.title')}>
                    <thead>
                      <tr>
                        <Th>{t('patients.code')}</Th>
                        <Th>{t('patients.fullName')}</Th>
                        <Th>{t('patients.sex')}</Th>
                        <Th numeric>{t('patients.age')}</Th>
                        <Th>{t('patients.phone')}</Th>
                        <Th>{t('patients.allergies')}</Th>
                        <Th>{t('admin.active')}</Th>
                        <Th>
                          <span className="sr-only">{t('patients.history')}</span>
                        </Th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((patient) => (
                        <tr key={patient.id}>
                          <Td>
                            <code>{patient.code}</code>
                          </Td>
                          <Td>
                            {canManage ? (
                              <Link to={`/patients/${patient.id}/edit`} className={textLink}>
                                {patient.fullName}
                              </Link>
                            ) : (
                              patient.fullName
                            )}
                          </Td>
                          <Td>{t(`patients.sexes.${patient.sex}`)}</Td>
                          <Td numeric>
                            {ageOn(patient.birthDate, now)}
                            {patient.birthDateEstimated && (
                              <span className="text-text-muted" title={t('patients.estimated')}>
                                {' ≈'}
                              </span>
                            )}
                          </Td>
                          <Td>{patient.phone ?? t('common.none')}</Td>
                          <Td>{t(`allergies.status.${patient.allergyRecord.status}`)}</Td>
                          <Td>{patient.isActive ? t('common.yes') : t('common.no')}</Td>
                          <Td>
                            <Link
                              to={`/patients/${patient.id}/dispensing`}
                              className={textLink}
                              aria-label={t('patients.historyOf', { name: patient.fullName })}
                            >
                              {t('patients.history')}
                            </Link>
                          </Td>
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
