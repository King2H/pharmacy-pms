import { PRESCRIPTION_KINDS, PRESCRIPTION_STATES, type PrescriptionKind, type PrescriptionQuery } from '@pms/shared';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('prescriptions.title')}</span>}
          actions={
            canManage && (
              <ButtonLink variant="primary" to="/prescriptions/new">
                {t('prescriptions.add')}
              </ButtonLink>
            )
          }
        />
        <FilterBar align="labels" role="search" label={t('prescriptions.filters')}>
          <div className={fieldStack}>
            <label htmlFor="prescriptions-search" className={fieldLabel}>
              {t('patients.search')}
            </label>
            <Input
              id="prescriptions-search"
              type="search"
              autoFocus
              autoComplete="off"
              value={searchText}
              aria-describedby="prescriptions-search-hint"
              onChange={(event) => setSearchText(event.target.value)}
            />
            <p id="prescriptions-search-hint" className={fieldHint}>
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
        </FilterBar>
        <QueryState query={prescriptions}>
          {({ prescriptions: rows, total }) => {
            const first = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
            const last = Math.min(page * PAGE_SIZE, total);
            return (
              <>
                <p role="status" className="mt-0 mb-4 text-body text-text-muted">
                  {t('patients.showing', { first, last, total })}
                </p>
                {total > 0 && (
                  <Table label={t('prescriptions.title')}>
                    <thead>
                      <tr>
                        <Th>{t('prescriptions.number')}</Th>
                        <Th>{t('prescriptions.issueDate')}</Th>
                        <Th>{t('prescriptions.patient')}</Th>
                        <Th>{t('prescriptions.prescriber')}</Th>
                        <Th>{t('prescriptions.kind')}</Th>
                        <Th numeric>{t('prescriptions.items')}</Th>
                        <Th>{t('prescriptions.validUntil')}</Th>
                        <Th>{t('prescriptions.state')}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((rx) => (
                        <tr key={rx.id}>
                          <Td>
                            <Link to={`/prescriptions/${rx.id}`} className={textLink}>
                              {rx.number}
                            </Link>
                          </Td>
                          <Td>
                            <DateText value={rx.issueDate} />
                          </Td>
                          <Td>
                            {rx.patient.fullName} <span className="text-text-muted">{rx.patient.code}</span>
                          </Td>
                          <Td>{rx.prescriber.fullName}</Td>
                          <Td>
                            {t(`prescriptions.kinds.${rx.kind}`)}
                            {rx.serialNumber && <span className="text-text-muted"> {rx.serialNumber}</span>}
                          </Td>
                          <Td numeric>{rx.itemCount}</Td>
                          <Td>
                            <DateText value={rx.validUntil} />
                          </Td>
                          <Td>
                            <StateBadge state={rx.state} />
                          </Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                )}
                <nav className="flex flex-wrap items-center gap-2" aria-label={t('products.pages')}>
                  <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>
                    {t('products.previous')}
                  </Button>
                  <Button disabled={last >= total} onClick={() => setPage(page + 1)}>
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
