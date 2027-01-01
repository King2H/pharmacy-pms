import {
  addDays,
  earliestChange,
  isTaxPeriodStart,
  TAX_RATE_KINDS,
  TAX_REGIMES,
  type TaxConfiguration,
  type TaxRateKind,
  type TaxRegime,
} from '@pms/shared';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ApprovalFields,
  approvalInput,
  approvalIssues,
  noApproval,
  type ApprovalDraft,
} from '../../components/ApprovalFields.js';
import { DateField } from '../../components/DateField.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import {
  Button,
  ButtonLink,
  DetailList,
  Field,
  Input,
  PageContainer,
  PageHeader,
  Select,
  Table,
  Td,
  Th,
} from '../../components/ui/index.js';
import { formActions, formAlert, formPanel, linkButton, sectionHeading } from '../../components/ui/styles.js';
import { useCalendar } from '../../components/useCalendar.js';
import { ApiError } from '../../lib/api.js';
import { formatDate } from '../../lib/dates.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { useScheduleTaxRate, useScheduleTaxRegime, useTaxConfiguration, useWithdrawTaxChange } from './queries.js';

/** The first day a regime may start after `today`: the first of a Gregorian or Ethiopian month. */
function firstRegimeDay(today: string): string {
  let day = earliestChange(today);
  while (!isTaxPeriodStart(day)) day = addDays(day, 1);
  return day;
}

const hasIssues = (approval: ApprovalDraft) => Object.values(approvalIssues(approval)).some(Boolean);

/** A refusal in words; a date refusal names the earliest day allowed. */
function useRefusal() {
  const { t, i18n } = useTranslation();
  const calendar = useCalendar();
  return (error: unknown) => {
    if (!error) return null;
    if (error instanceof ApiError && error.code === 'TAX_CHANGE_DATE') {
      const earliest = formatDate(String(error.details.earliest), calendar, i18n.language === 'am' ? 'am' : 'en');
      return t(`tax.dateRefused.${String(error.details.reason)}`, { earliest });
    }
    if (error instanceof ApiError && error.code === 'APPROVAL_FAILED')
      return t(`counter.refused.${String(error.details.reason)}`, errorMessage(t, error));
    return errorMessage(t, error);
  };
}

/**
 * `/tax-settings` (#129, ADR-0013): the tax regime and rates in force today and every change from a date. An administrator
 * changes them from a later day (a regime from the first day of a Gregorian or Ethiopian month), with a second
 * administrator's approval and a reason, and may withdraw a change until it starts.
 */
export function TaxSettingsPage() {
  const { t } = useTranslation();
  const { permissions } = useSignedIn();
  const configuration = useTaxConfiguration();
  const manage = permissions.includes('settings.manage');
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('tax.title')}</span>}
          description={t('tax.explain')}
          actions={
            (permissions.includes('finance.manage') || permissions.includes('reports.all')) && (
              <ButtonLink variant="quiet" to="/tax-summary">
                {t('nav.taxSummary')}
              </ButtonLink>
            )
          }
        />
        <QueryState query={configuration}>
          {(data) => (
            <>
              <InForce data={data} />
              <Changes data={data} manage={manage} />
              {manage && (
                <>
                  <RegimeForm today={data.today} />
                  <RateForm today={data.today} />
                </>
              )}
            </>
          )}
        </QueryState>
      </section>
    </PageContainer>
  );
}

function InForce({ data }: { data: TaxConfiguration }) {
  const { t } = useTranslation();
  const rows: [string, string][] = [
    [t('tax.regime'), t(`tax.regimes.${data.regime}`)],
    [t('tax.kinds.vat'), `${data.rates.vat} %`],
    [t('tax.kinds.turnover_tax'), `${data.rates.turnoverTax} %`],
    [
      t('tax.kinds.withholding'),
      t('tax.withholdingRule', {
        rate: data.rates.withholding.ratePercent,
        threshold: data.rates.withholding.threshold,
      }),
    ],
  ];
  return (
    <section aria-labelledby="in-force-title">
      <h2 id="in-force-title" className={sectionHeading}>
        {t('tax.inForce')} <DateText value={data.today} />
      </h2>
      <DetailList items={rows.map(([label, value]) => ({ label, value }))} />
    </section>
  );
}

interface Change {
  type: 'regimes' | 'rates';
  id: string;
  effectiveFrom: string;
  what: string;
  status: 'superseded' | 'in_force' | 'scheduled';
  reason: string;
  createdBy: string | null;
  approvedBy: string | null;
}

function Changes({ data, manage }: { data: TaxConfiguration; manage: boolean }) {
  const { t } = useTranslation();
  const [withdrawing, setWithdrawing] = useState<Change | null>(null);
  const changes: Change[] = [
    ...data.regimeChanges.map((change) => ({
      ...change,
      type: 'regimes' as const,
      what: `${t('tax.regime')}: ${t(`tax.regimes.${change.regime}`)}`,
    })),
    ...data.rateChanges.map((change) => ({
      ...change,
      type: 'rates' as const,
      what:
        change.kind === 'withholding'
          ? `${t('tax.kinds.withholding')}: ${t('tax.withholdingRule', { rate: change.ratePercent, threshold: change.threshold })}`
          : `${t(`tax.kinds.${change.kind}`)}: ${change.ratePercent} %`,
    })),
  ].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
  return (
    <section aria-labelledby="changes-title">
      <h2 id="changes-title" className={sectionHeading}>
        {t('tax.changes')}
      </h2>
      <Table>
        <thead>
          <tr>
            <Th>{t('tax.from')}</Th>
            <Th>{t('tax.change')}</Th>
            <Th>{t('tax.status')}</Th>
            <Th>{t('tax.reason')}</Th>
            <Th>{t('tax.approvedBy')}</Th>
            {manage && <Th />}
          </tr>
        </thead>
        <tbody>
          {changes.map((change) => (
            <tr key={change.id}>
              <Td>
                <DateText value={change.effectiveFrom} />
              </Td>
              <Td>{change.what}</Td>
              <Td>{t(`tax.statuses.${change.status}`)}</Td>
              <Td>{change.reason}</Td>
              <Td>
                {change.approvedBy
                  ? t('tax.askedAndApproved', { asked: change.createdBy, approved: change.approvedBy })
                  : '—'}
              </Td>
              {manage && (
                <Td>
                  {change.status === 'scheduled' && (
                    <button type="button" className={linkButton} onClick={() => setWithdrawing(change)}>
                      {t('tax.withdraw')}
                    </button>
                  )}
                </Td>
              )}
            </tr>
          ))}
        </tbody>
      </Table>
      {withdrawing && <WithdrawForm key={withdrawing.id} change={withdrawing} onDone={() => setWithdrawing(null)} />}
    </section>
  );
}

function WithdrawForm({ change, onDone }: { change: Change; onDone: () => void }) {
  const { t } = useTranslation();
  const refusal = useRefusal();
  const withdraw = useWithdrawTaxChange();
  const [approval, setApproval] = useState<ApprovalDraft>(noApproval);
  const [checked, setChecked] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setChecked(true);
    if (hasIssues(approval)) return;
    withdraw.mutate(
      { type: change.type, id: change.id, body: { approval: approvalInput(approval) } },
      { onSuccess: onDone },
    );
  };
  const message = refusal(withdraw.error);
  return (
    <form aria-labelledby="withdraw-title" onSubmit={submit} noValidate className={formPanel}>
      <h3 id="withdraw-title" className="mt-0 mb-4 text-body font-semibold text-text">
        {t('tax.withdrawTitle', { what: change.what })}
      </h3>
      <ApprovalFields
        title={t('tax.approvalTitle')}
        explain={t('tax.approvalExplain')}
        approval={approval}
        onChange={setApproval}
        checked={checked}
      />
      {message && (
        <p role="alert" className={`${formAlert} mt-4`}>
          {message}
        </p>
      )}
      <div className={formActions}>
        <Button type="submit" variant="danger" disabled={withdraw.isPending}>
          {t('tax.withdraw')}
        </Button>
        <Button onClick={onDone}>{t('common.cancel')}</Button>
      </div>
    </form>
  );
}

function RegimeForm({ today }: { today: string }) {
  const { t } = useTranslation();
  const refusal = useRefusal();
  const schedule = useScheduleTaxRegime();
  const [regime, setRegime] = useState<TaxRegime>('vat');
  const [effectiveFrom, setEffectiveFrom] = useState<string | null>(firstRegimeDay(today));
  const [approval, setApproval] = useState<ApprovalDraft>(noApproval);
  const [checked, setChecked] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setChecked(true);
    if (effectiveFrom === null || hasIssues(approval)) return;
    schedule.mutate(
      { regime, effectiveFrom, approval: approvalInput(approval) },
      {
        onSuccess: () => {
          setApproval(noApproval);
          setChecked(false);
        },
      },
    );
  };
  const message = refusal(schedule.error);
  return (
    <form aria-labelledby="regime-form-title" onSubmit={submit} noValidate className={formPanel}>
      <h2 id="regime-form-title" className="mt-0 mb-1 text-section font-semibold text-text">
        {t('tax.changeRegime')}
      </h2>
      <p className="mt-0 mb-4 text-body text-text-muted">{t('tax.changeRegimeExplain')}</p>
      <div className="mb-4 flex flex-col gap-4">
        <div className="max-w-xs">
          <Field label={t('tax.regime')}>
            <Select value={regime} onChange={(event) => setRegime(event.target.value as TaxRegime)}>
              {TAX_REGIMES.map((code) => (
                <option key={code} value={code}>
                  {t(`tax.regimes.${code}`)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <DateField label={t('tax.from')} value={effectiveFrom} onChange={setEffectiveFrom} />
      </div>
      <ApprovalFields
        title={t('tax.approvalTitle')}
        explain={t('tax.approvalExplain')}
        approval={approval}
        onChange={setApproval}
        checked={checked}
      />
      {message && (
        <p role="alert" className={`${formAlert} mt-4`}>
          {message}
        </p>
      )}
      <div className={formActions}>
        <Button type="submit" variant="primary" disabled={schedule.isPending}>
          {t('tax.scheduleRegime')}
        </Button>
      </div>
    </form>
  );
}

function RateForm({ today }: { today: string }) {
  const { t } = useTranslation();
  const refusal = useRefusal();
  const schedule = useScheduleTaxRate();
  const [kind, setKind] = useState<TaxRateKind>('vat');
  const [ratePercent, setRatePercent] = useState('');
  const [threshold, setThreshold] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState<string | null>(earliestChange(today));
  const [approval, setApproval] = useState<ApprovalDraft>(noApproval);
  const [checked, setChecked] = useState(false);
  const withholding = kind === 'withholding';
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setChecked(true);
    if (effectiveFrom === null || ratePercent.trim() === '' || (withholding && threshold.trim() === '')) return;
    if (hasIssues(approval)) return;
    schedule.mutate(
      {
        kind,
        ratePercent: ratePercent.trim(),
        threshold: withholding ? threshold.trim() : null,
        effectiveFrom,
        approval: approvalInput(approval),
      },
      {
        onSuccess: () => {
          setApproval(noApproval);
          setChecked(false);
        },
      },
    );
  };
  const message = refusal(schedule.error);
  return (
    <form aria-labelledby="rate-form-title" onSubmit={submit} noValidate className={formPanel}>
      <h2 id="rate-form-title" className="mt-0 mb-4 text-section font-semibold text-text">
        {t('tax.changeRate')}
      </h2>
      <div className="mb-4 flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t('tax.rateKind')}>
            <Select value={kind} onChange={(event) => setKind(event.target.value as TaxRateKind)}>
              {TAX_RATE_KINDS.map((code) => (
                <option key={code} value={code}>
                  {t(`tax.kinds.${code}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('tax.ratePercent')}>
            <Input
              inputMode="decimal"
              value={ratePercent}
              aria-invalid={checked && ratePercent.trim() === ''}
              onChange={(event) => setRatePercent(event.target.value)}
            />
          </Field>
          {withholding && (
            <Field label={t('tax.threshold')}>
              <Input
                inputMode="decimal"
                value={threshold}
                aria-invalid={checked && threshold.trim() === ''}
                onChange={(event) => setThreshold(event.target.value)}
              />
            </Field>
          )}
        </div>
        <DateField label={t('tax.from')} value={effectiveFrom} onChange={setEffectiveFrom} />
      </div>
      <ApprovalFields
        title={t('tax.approvalTitle')}
        explain={t('tax.approvalExplain')}
        approval={approval}
        onChange={setApproval}
        checked={checked}
      />
      {message && (
        <p role="alert" className={`${formAlert} mt-4`}>
          {message}
        </p>
      )}
      <div className={formActions}>
        <Button type="submit" variant="primary" disabled={schedule.isPending}>
          {t('tax.scheduleRate')}
        </Button>
      </div>
    </form>
  );
}
