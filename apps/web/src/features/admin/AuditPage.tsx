import { AUDIT_ACTION_CODES, type AuditEvent, type User } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { SearchPicker } from '../../components/SearchPicker.js';
import { SelectField } from '../../components/SelectField.js';
import { Button, FilterBar, Input, PageContainer, PageHeader, Table, Td, Th } from '../../components/ui/index.js';
import { fieldHint, fieldLabel, fieldStack, linkButton, textLink } from '../../components/ui/styles.js';
import { adminApi, type AuditFilter } from './api.js';
import { adminKeys, useAuditEvents } from './queries.js';

/** The area of an action, by its first part: how the action filter is grouped. */
const AREAS: Record<string, string> = {
  installation: 'access',
  auth: 'access',
  user: 'access',
  role: 'access',
  setting: 'access',
  approval: 'access',
  product_unit: 'catalogue',
  barcode: 'catalogue',
  price: 'catalogue',
  markup_cap: 'catalogue',
  stock_level: 'catalogue',
  reference: 'catalogue',
  generic: 'catalogue',
  product: 'catalogue',
  supplier: 'purchasing',
  purchase_order: 'purchasing',
  goods_receipt: 'purchasing',
  stock_transfer: 'inventory',
  stock_adjustment: 'inventory',
  stock_count: 'inventory',
  batch: 'inventory',
  expiry: 'inventory',
  alert: 'inventory',
  opening_stock: 'inventory',
  disposal: 'inventory',
  stock: 'inventory',
  supplier_return: 'purchasing',
  supplier_invoice: 'finance',
  tax: 'finance',
  supplier_payment: 'finance',
  supplier_credit_note: 'finance',
  expense: 'finance',
  expense_category: 'finance',
  payment_method: 'finance',
  customer: 'finance',
  customer_payment: 'finance',
  patient: 'clinical',
  facility: 'clinical',
  prescriber: 'clinical',
  prescription: 'clinical',
  cash_drawer: 'sales',
  shift: 'sales',
  sale: 'sales',
  dispensing_order: 'sales',
  day: 'sales',
};
const AREA_ORDER = ['access', 'sales', 'clinical', 'catalogue', 'purchasing', 'inventory', 'finance', 'other'] as const;

const PATIENT_NUMBER = /^P[0-9]{6,}$/;

export const areaOf = (action: string) => AREAS[action.split('.')[0] ?? ''] ?? 'other';

/** Details shown in a row; the rest wait behind "n more". */
const SHOWN_DETAILS = 3;

/** camelCase to words: `baseUnitsOut` → `base units out`. */
const words = (key: string) => key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
const valueText = (value: unknown) =>
  value === null ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value);

/** Where the record an event is about can be opened by this user, if it has a page. */
export type RecordLink = (entityType: string, entityId: string) => string | null;

/** The audit trail (FR-AUD-1), newest first, filtered by action, user and dates; a page at a time. */
export function AuditPage({ recordLink, canListUsers }: { recordLink: RecordLink; canListUsers: boolean }) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<AuditFilter>({});
  const [days, setDays] = useState<{ from: string | null; to: string | null }>({ from: null, to: null });
  const events = useAuditEvents(filter);
  // Only those who manage users may search them (to filter by one); the events carry the names anyway.
  const [user, setUser] = useState<User | null>(null);
  // A patient number (#117): typed, not picked, so whoever reads the log needs no access to patient records.
  const [patient, setPatient] = useState('');
  const set = (next: AuditFilter) => setFilter((current) => ({ ...current, ...next }));
  const filtered = Object.values(filter).some((value) => value !== undefined);
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader title={<span id="page-title">{t('audit.title')}</span>} description={t('audit.explain')} />
        <FilterBar align="labels" role="search" label={t('audit.filters')}>
          <SelectField
            label={t('audit.action')}
            value={filter.action ?? ''}
            onChange={(event) => set({ action: event.target.value || undefined })}
          >
            <option value="">{t('audit.allActions')}</option>
            {AREA_ORDER.map((area) => {
              const actions = AUDIT_ACTION_CODES.filter((action) => areaOf(action) === area);
              return actions.length === 0 ? null : (
                <optgroup key={area} label={t(`audit.areas.${area}`)}>
                  {actions.map((action) => (
                    <option key={action} value={action}>
                      {t(`audit.actions.${action}`)}
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </SelectField>
          {canListUsers && (
            <SearchPicker
              label={t('audit.user')}
              value={user}
              onChange={(picked) => {
                setUser(picked);
                set({ userId: picked?.id });
              }}
              queryKey={[...adminKeys.all, 'users', 'pick']}
              search={(search, limit, signal) => adminApi.users(search, signal, limit)}
              itemKey={(u) => u.id}
              itemLabel={(u) => `${u.fullName} (${u.username})`}
              clearable
            />
          )}
          <div className={fieldStack}>
            <label htmlFor="audit-patient" className={fieldLabel}>
              {t('audit.patient')}
            </label>
            <Input
              id="audit-patient"
              value={patient}
              placeholder="P000001"
              aria-describedby="audit-patient-hint"
              onChange={(event) => {
                const typed = event.target.value;
                setPatient(typed);
                const code = typed.trim().toUpperCase();
                if (code === '') set({ patient: undefined });
                else if (PATIENT_NUMBER.test(code)) set({ patient: code });
              }}
            />
            <small id="audit-patient-hint" className={fieldHint}>
              {t('audit.patientHint')}
            </small>
          </div>
          <div className="col-span-full flex flex-wrap items-end gap-x-6 gap-y-4">
            <DateField
              label={t('audit.from')}
              value={days.from}
              onChange={(day) => {
                setDays((current) => ({ ...current, from: day }));
                set({ from: day ? new Date(`${day}T00:00:00`).toISOString() : undefined });
              }}
            />
            <DateField
              label={t('audit.to')}
              value={days.to}
              onChange={(day) => {
                setDays((current) => ({ ...current, to: day }));
                set({ to: day ? new Date(`${day}T23:59:59.999`).toISOString() : undefined });
              }}
            />
            {filtered && (
              <div>
                <Button
                  onClick={() => {
                    setFilter({});
                    setUser(null);
                    setPatient('');
                    setDays({ from: null, to: null });
                  }}
                >
                  {t('audit.clear')}
                </Button>
              </div>
            )}
          </div>
        </FilterBar>
        <QueryState query={events}>
          {(data) => {
            const rows = data.pages.flatMap((page) => page.events);
            return rows.length === 0 ? (
              <p className="mt-0 mb-4 text-body text-text-muted">{t('audit.none')}</p>
            ) : (
              <>
                <Table label={t('audit.title')}>
                  <thead>
                    <tr>
                      <Th>{t('audit.when')}</Th>
                      <Th>{t('audit.who')}</Th>
                      <Th>{t('audit.what')}</Th>
                      <Th>{t('audit.record')}</Th>
                      <Th>{t('audit.details')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((event) => (
                      <AuditRow key={event.seq} event={event} recordLink={recordLink} />
                    ))}
                  </tbody>
                </Table>
                {events.hasNextPage && (
                  <div>
                    <Button onClick={() => void events.fetchNextPage()} disabled={events.isFetchingNextPage}>
                      {t('audit.older')}
                    </Button>
                  </div>
                )}
              </>
            );
          }}
        </QueryState>
      </section>
    </PageContainer>
  );
}

function AuditRow({ event, recordLink }: { event: AuditEvent; recordLink: RecordLink }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  // The record's own name where the event carries one: a document number, a code or a username.
  const nameKey = ['number', 'code', 'username'].find((key) => typeof event.data[key] === 'string');
  const number = nameKey ? (event.data[nameKey] as string) : null;
  const details = Object.entries(event.data).filter(([key]) => key !== nameKey);
  const shown = expanded ? details : details.slice(0, SHOWN_DETAILS);
  // Sign-ins and the like are about the user who did them: the "who" column says it already.
  const aboutThemselves = event.entityType === 'user' && event.entityId === event.userId;
  const entity = event.entityType ? t(`audit.entities.${event.entityType}`, { defaultValue: event.entityType }) : null;
  const link = event.entityType && event.entityId ? recordLink(event.entityType, event.entityId) : null;
  const label = number ?? entity;
  return (
    <tr>
      <Td>
        <span className="whitespace-nowrap">
          <DateText value={event.occurredAt} dateTime />
        </span>
      </Td>
      <Td>
        <span className="whitespace-nowrap">
          {event.userId === null ? t('audit.system') : (event.userName ?? t('audit.unknownUser'))}
        </span>
      </Td>
      <Td>{t(`audit.actions.${event.action}`, { defaultValue: event.action })}</Td>
      <Td>
        {aboutThemselves || !label ? null : link ? (
          <Link to={link} className={textLink}>
            {number ? `${entity} ${number}` : label}
          </Link>
        ) : number ? (
          `${entity} ${number}`
        ) : (
          label
        )}
      </Td>
      <Td>
        {shown.length > 0 && (
          <dl className="m-0 flex flex-wrap gap-x-4 gap-y-0.5">
            {shown.map(([key, value]) => (
              <div key={key} className="flex gap-1.5">
                <dt className="text-text-muted">{words(key)}</dt>
                <dd className="m-0 wrap-anywhere">{valueText(value)}</dd>
              </div>
            ))}
          </dl>
        )}
        {!expanded && details.length > SHOWN_DETAILS && (
          <button type="button" className={linkButton} onClick={() => setExpanded(true)}>
            {t('audit.moreDetails', { count: details.length - SHOWN_DETAILS })}
          </button>
        )}
      </Td>
    </tr>
  );
}
