import { PRESCRIPTION_KINDS, PRESCRIPTION_STATES, type PrescriptionKind, type PrescriptionQuery } from '@pms/shared';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { useSignedIn } from '../auth/index.js';
import { StateBadge } from './StateBadge.js';
import { usePrescriptions } from './queries.js';

const PAGE_SIZE = 50;
/** Results follow the typing after this pause. */
const TYPING_PAUSE_MS = 250;

type StateFilter = PrescriptionQuery['state'];

/**
 * The prescription register (#111): every prescription entered, newest first, found by number, the special form's
 * serial number, the patient (name or number) or the prescriber, and filtered by state and kind.
 */
export function PrescriptionsPage() {
  const { t } = useTranslation();
  const canManage = useSignedIn().permissions.includes('patients.manage');
  const [params, setParams] = useSearchParams();
  const search = params.get('q') ?? '';
  const [searchText, setSearchText] = useState(search);
  const [state, setState] = useState<StateFilter>('all');
  const [kind, setKind] = useState<PrescriptionKind | ''>('');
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
  const prescriptions = usePrescriptions({
    search: search || undefined,
    state,
    kind: kind || undefined,
    page,
    pageSize: PAGE_SIZE,
  });

  return (
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('prescriptions.title')}</h1>
        {canManage && (
          <Link className="button primary" to="/prescriptions/new">
            {t('prescriptions.add')}
          </Link>
        )}
      </div>
      <div className="filters" role="search" aria-label={t('prescriptions.filters')}>
        <div className="field">
          <label htmlFor="prescriptions-search">{t('patients.search')}</label>
          <input
            id="prescriptions-search"
            type="search"
            autoFocus
            autoComplete="off"
            value={searchText}
            aria-describedby="prescriptions-search-hint"
            onChange={(event) => setSearchText(event.target.value)}
          />
          <p id="prescriptions-search-hint" className="field-hint">
            {t('prescriptions.searchHint')}
          </p>
        </div>
        <SelectField
          label={t('prescriptions.state')}
          value={state}
          onChange={(event) => {
            setState(event.target.value as StateFilter);
            setPage(1);
          }}
        >
          <option value="all">{t('prescriptions.states.all')}</option>
          <option value="active">{t('prescriptions.states.active')}</option>
          {PRESCRIPTION_STATES.map((value) => (
            <option key={value} value={value}>
              {t(`prescriptions.states.${value}`)}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t('prescriptions.kind')}
          value={kind}
          onChange={(event) => {
            setKind(event.target.value as PrescriptionKind | '');
            setPage(1);
          }}
        >
          <option value="">{t('prescriptions.kinds.all')}</option>
          {PRESCRIPTION_KINDS.map((value) => (
            <option key={value} value={value}>
              {t(`prescriptions.kinds.${value}`)}
            </option>
          ))}
        </SelectField>
      </div>
      <QueryState query={prescriptions}>
        {({ prescriptions: rows, total }) => {
          const first = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
          const last = Math.min(page * PAGE_SIZE, total);
          return (
            <>
              <p role="status">{t('patients.showing', { first, last, total })}</p>
              {total > 0 && (
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{t('prescriptions.number')}</th>
                      <th scope="col">{t('prescriptions.issueDate')}</th>
                      <th scope="col">{t('prescriptions.patient')}</th>
                      <th scope="col">{t('prescriptions.prescriber')}</th>
                      <th scope="col">{t('prescriptions.kind')}</th>
                      <th scope="col">{t('prescriptions.items')}</th>
                      <th scope="col">{t('prescriptions.validUntil')}</th>
                      <th scope="col">{t('prescriptions.state')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((rx) => (
                      <tr key={rx.id}>
                        <td>
                          <Link to={`/prescriptions/${rx.id}`}>{rx.number}</Link>
                        </td>
                        <td>
                          <DateText value={rx.issueDate} />
                        </td>
                        <td>
                          {rx.patient.fullName} <span className="muted">{rx.patient.code}</span>
                        </td>
                        <td>{rx.prescriber.fullName}</td>
                        <td>
                          {t(`prescriptions.kinds.${rx.kind}`)}
                          {rx.serialNumber && <span className="muted"> {rx.serialNumber}</span>}
                        </td>
                        <td>{rx.itemCount}</td>
                        <td>
                          <DateText value={rx.validUntil} />
                        </td>
                        <td>
                          <StateBadge state={rx.state} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <nav className="pager" aria-label={t('products.pages')}>
                <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  {t('products.previous')}
                </button>
                <button type="button" disabled={last >= total} onClick={() => setPage(page + 1)}>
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
