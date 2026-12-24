import { ageOn, type PatientQuery } from '@pms/shared';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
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
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('patients.title')}</h1>
        {canManage && (
          <Link className="button primary" to="/patients/new">
            {t('patients.add')}
          </Link>
        )}
      </div>
      <div className="filters" role="search" aria-label={t('patients.filters')}>
        <div className="field">
          <label htmlFor="patient-search">{t('patients.search')}</label>
          <input
            id="patient-search"
            type="search"
            autoFocus
            autoComplete="off"
            value={searchText}
            aria-describedby="patient-search-hint"
            onChange={(event) => setSearchText(event.target.value)}
          />
          <p id="patient-search-hint" className="field-hint">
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
      </div>
      <QueryState query={patients}>
        {({ patients: list, total }) => {
          const page = query.page ?? 1;
          const first = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
          const last = Math.min(page * PAGE_SIZE, total);
          return (
            <>
              <p role="status">{t('patients.showing', { first, last, total })}</p>
              {list.length > 0 && (
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{t('patients.code')}</th>
                      <th scope="col">{t('patients.fullName')}</th>
                      <th scope="col">{t('patients.sex')}</th>
                      <th scope="col" className="number">
                        {t('patients.age')}
                      </th>
                      <th scope="col">{t('patients.phone')}</th>
                      <th scope="col">{t('patients.allergies')}</th>
                      <th scope="col">{t('admin.active')}</th>
                      <th scope="col">
                        <span className="visually-hidden">{t('patients.history')}</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((patient) => (
                      <tr key={patient.id}>
                        <td>
                          <code>{patient.code}</code>
                        </td>
                        <td>
                          {canManage ? (
                            <Link to={`/patients/${patient.id}/edit`}>{patient.fullName}</Link>
                          ) : (
                            patient.fullName
                          )}
                        </td>
                        <td>{t(`patients.sexes.${patient.sex}`)}</td>
                        <td className="number">
                          {ageOn(patient.birthDate, now)}
                          {patient.birthDateEstimated && (
                            <span className="muted" title={t('patients.estimated')}>
                              {' ≈'}
                            </span>
                          )}
                        </td>
                        <td>{patient.phone ?? t('common.none')}</td>
                        <td>{t(`allergies.status.${patient.allergyRecord.status}`)}</td>
                        <td>{patient.isActive ? t('common.yes') : t('common.no')}</td>
                        <td>
                          <Link
                            to={`/patients/${patient.id}/dispensing`}
                            aria-label={t('patients.historyOf', { name: patient.fullName })}
                          >
                            {t('patients.history')}
                          </Link>
                        </td>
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
