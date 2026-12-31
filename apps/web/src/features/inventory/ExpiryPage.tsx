import {
  formatExpiry,
  Money,
  type ExpiryLine,
  type ExpiryReportQuery,
  type ExpiryReportResponse,
  type ExpiryTotal,
} from '@pms/shared';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { ReportActions } from '../../components/ReportActions.js';
import { ReportPeriodFields, useReportPeriod } from '../../components/ReportPeriod.js';
import {
  Badge,
  ButtonLink,
  EmptyState,
  Field,
  FilterBar,
  PageContainer,
  PageHeader,
  Select,
  Table,
  Td,
  Th,
} from '../../components/ui/index.js';
import { innerTable, textLink } from '../../components/ui/styles.js';
import type { SheetData } from '../../lib/xlsx.js';
import { useSignedIn } from '../auth/index.js';
import { monthName } from './expiryText.js';
import { useExpiryReport } from './queries.js';

/** How urgent a lot is, by its threshold: the shortest is urgent, the longest only worth watching. */
function urgency(threshold: number | null, thresholds: readonly number[]): 'urgent' | 'soon' | 'watch' {
  if (threshold === null || threshold === Math.min(...thresholds)) return 'urgent';
  return threshold === Math.max(...thresholds) ? 'watch' : 'soon';
}

/** How each urgency reads: the badge's tone, and the colour of a summary card's edge. */
const urgencyTone: Record<'urgent' | 'soon' | 'watch', 'danger' | 'warning' | 'info'> = {
  urgent: 'danger',
  soon: 'warning',
  watch: 'info',
};
const cardEdge: Record<'urgent' | 'soon' | 'watch' | 'expired', string> = {
  urgent: 'border-s-danger',
  soon: 'border-s-warning',
  watch: 'border-s-info',
  expired: 'border-s-danger',
};

/** The report as one sheet: the lots expiring, then the expired lots still held when they are listed. */
function expirySheet(t: TFunction, data: ExpiryReportResponse, language: 'am' | 'en'): SheetData {
  const withCost = data.totals.expired.value !== null;
  const head = [
    t('expiry.product'),
    t('expiry.batch'),
    t('expiry.expires'),
    t('expiry.location'),
    t('expiry.quantity'),
    ...(withCost ? [t('expiry.worth')] : []),
  ];
  const row = (line: ExpiryLine) => [
    `${line.product.brandName} (${line.product.internalCode})`,
    line.batchNo,
    line.expiryDate,
    language === 'am' ? line.location.nameAm : line.location.nameEn,
    String(line.quantity),
    ...(withCost ? [line.value ?? ''] : []),
  ];
  const listed = data.month === null && data.period === null;
  return {
    name: t('expiry.sheet'),
    rows: [
      head,
      ...data.near.map(row),
      ...(listed && data.expired.length > 0 ? [[], [t('expiry.expiredTitle')], ...data.expired.map(row)] : []),
    ],
    numberColumns: withCost ? [4, 5] : [4],
    widths: [30, 16, 12, 18, 10, 14],
  };
}

/**
 * Near expiry (#67, FR-BAT-4): stock that expires within the thresholds of `expiry.near_expiry_days`, nearest first,
 * with what it is worth and what to do while there is time; and expired stock still held, waiting for a return or a
 * disposal. With `?month=YYYY-MM` (from the expiry calendar), the stock expiring in that month; or, chosen here, the
 * stock expiring in a period in either calendar (#140).
 */
export function ExpiryPage() {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'am' ? 'am' : 'en';
  const [params] = useSearchParams();
  const month = params.get('month') ?? undefined;
  const { permissions } = useSignedIn();
  const canReturn = permissions.includes('purchasing.manage');
  const canDispose = permissions.includes('inventory.dispose');
  const [view, setView] = useState<'thresholds' | 'period'>('thresholds');
  const period = useReportPeriod();
  const inPeriod = !month && view === 'period';
  const query: ExpiryReportQuery | null = month
    ? { month }
    : inPeriod
      ? period.query && { from: period.query.from, to: period.query.to }
      : {};
  const report = useExpiryReport(query ?? {}, query !== null);
  const narrowed = Boolean(month) || inPeriod;
  const money = (value: string | null) => (value === null ? '—' : Money.of(value).format(language));
  const location = (line: ExpiryLine) => (language === 'am' ? line.location.nameAm : line.location.nameEn);
  const product = (line: ExpiryLine) => `${line.product.brandName} (${line.product.internalCode})`;
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={
            <span id="page-title">
              {month
                ? t('expiry.monthTitle', { month: monthName(month, language) })
                : inPeriod
                  ? t('expiry.periodTitle')
                  : t('expiry.title')}
            </span>
          }
          description={month ? undefined : t('expiry.explain')}
          actions={
            <ButtonLink to={month ? '/expiry' : '/expiry/calendar'}>
              {month ? t('expiry.backToList') : t('expiry.calendar')}
            </ButtonLink>
          }
        />
        {!month && (
          <FilterBar>
            <Field label={t('expiry.view')}>
              <Select value={view} onChange={(event) => setView(event.target.value as 'thresholds' | 'period')}>
                <option value="thresholds">{t('expiry.views.thresholds')}</option>
                <option value="period">{t('expiry.views.period')}</option>
              </Select>
            </Field>
          </FilterBar>
        )}
        {inPeriod && <ReportPeriodFields period={period} branchCode="" scopes={false} />}
        {query === null ? (
          <p className="m-0 text-body text-text-muted">{t('report.chooseRange')}</p>
        ) : (
          <QueryState query={report}>
            {(data) => {
              const withCost = data.totals.expired.value !== null;
              const card = (
                key: string,
                label: string,
                total: ExpiryTotal,
                edge: keyof typeof cardEdge,
                href?: string,
              ) => (
                <div
                  key={key}
                  className={`flex flex-col gap-1 rounded-lg border border-s-4 border-border bg-surface px-4 py-3 shadow-card ${cardEdge[edge]}`}
                >
                  <span className="text-small text-text-muted">{label}</span>
                  <strong className="text-section font-semibold text-text">
                    {t('expiry.lots', { count: total.lots })}
                  </strong>
                  <span className="text-small text-text-muted">
                    {t('expiry.units', { count: total.quantity })}
                    {withCost && ` · ${money(total.value)}`}
                  </span>
                  {href && total.lots > 0 && (
                    <a href={href} className={`self-start text-body ${textLink}`}>
                      {t('expiry.review')}
                    </a>
                  )}
                </div>
              );
              return (
                <>
                  <ReportActions
                    file={
                      data.period
                        ? `expiry-${data.period.from}-${data.period.to}`
                        : `expiry-${data.month ?? data.today}`
                    }
                    disabled={data.near.length + data.expired.length === 0}
                    sheet={() => expirySheet(t, data, language)}
                  />
                  {!narrowed && (
                    <div
                      className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
                      role="group"
                      aria-label={t('expiry.summary')}
                    >
                      {data.totals.thresholds.map((total) =>
                        card(
                          String(total.days),
                          t('expiry.within', { count: total.days }),
                          total,
                          urgency(total.days, data.thresholds),
                        ),
                      )}
                      {card('expired', t('expiry.expiredTitle'), data.totals.expired, 'expired', '#expired')}
                    </div>
                  )}
                  {data.near.length === 0 ? (
                    <EmptyState
                      message={month ? t('expiry.noneInMonth') : inPeriod ? t('expiry.noneInPeriod') : t('expiry.none')}
                    />
                  ) : (
                    <Table>
                      <caption className="visually-hidden">{t('expiry.title')}</caption>
                      <thead>
                        <tr>
                          <Th>{t('expiry.product')}</Th>
                          <Th>{t('expiry.batch')}</Th>
                          <Th>{t('expiry.expires')}</Th>
                          <Th>{t('expiry.location')}</Th>
                          <Th numeric>{t('expiry.quantity')}</Th>
                          {withCost && <Th numeric>{t('expiry.worth')}</Th>}
                          <Th>{t('expiry.actions')}</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.near.map((line) => (
                          <tr key={`${line.batchId}|${line.location.id}`}>
                            <Td>{product(line)}</Td>
                            <Td>
                              <Link to={`/batches/${line.batchId}`} className={textLink}>
                                {line.batchNo}
                              </Link>
                              {line.batchStatus !== 'ok' && (
                                <span className="text-text-muted"> · {t(`batches.statuses.${line.batchStatus}`)}</span>
                              )}
                            </Td>
                            <Td>
                              <span className="whitespace-nowrap">
                                {formatExpiry({ date: line.expiryDate, precision: line.expiryPrecision })}{' '}
                                <Badge tone={urgencyTone[urgency(line.threshold, data.thresholds)]}>
                                  {t('expiry.daysLeft', { count: line.daysLeft })}
                                </Badge>
                              </span>
                            </Td>
                            <Td>{location(line)}</Td>
                            <Td numeric>{line.quantity}</Td>
                            {withCost && <Td numeric>{money(line.value)}</Td>}
                            <Td>
                              {line.actions.length === 0 ? (
                                <span className="text-text-muted">—</span>
                              ) : (
                                <ul aria-label={t('expiry.actions')} className="m-0 flex list-none flex-wrap gap-1 p-0">
                                  {line.actions.map((action) => (
                                    <li
                                      key={action}
                                      title={t(`expiry.actionHelp.${action}`)}
                                      className="rounded-sm border border-solid border-border px-2 py-0.5 text-small whitespace-nowrap"
                                    >
                                      {t(`expiry.actionNames.${action}`)}
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </Td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  )}
                  {!narrowed && (
                    <section
                      aria-labelledby="expired"
                      className="mb-6 rounded-lg border border-border bg-surface p-4 shadow-card sm:p-6"
                    >
                      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                        <h2 id="expired" className="m-0 text-section font-semibold text-text">
                          {t('expiry.expiredTitle')}
                        </h2>
                        {data.expired.length > 0 && (canReturn || canDispose) && (
                          <div className="flex flex-wrap items-center gap-2 print:hidden">
                            {canReturn && (
                              <ButtonLink to="/supplier-returns/new">{t('expiry.returnToSupplier')}</ButtonLink>
                            )}
                            {canDispose && <ButtonLink to="/disposals/new">{t('expiry.dispose')}</ButtonLink>}
                          </div>
                        )}
                      </div>
                      <p className="mt-0 mb-4 text-body text-text-muted">{t('expiry.expiredExplain')}</p>
                      {data.expired.length === 0 ? (
                        <EmptyState message={t('expiry.noneExpired')} />
                      ) : (
                        <div className="overflow-x-auto">
                          <table className={innerTable}>
                            <thead>
                              <tr>
                                <Th>{t('expiry.product')}</Th>
                                <Th>{t('expiry.batch')}</Th>
                                <Th>{t('expiry.expiredOn')}</Th>
                                <Th>{t('expiry.location')}</Th>
                                <Th numeric>{t('expiry.quantity')}</Th>
                                {withCost && <Th numeric>{t('expiry.worth')}</Th>}
                              </tr>
                            </thead>
                            <tbody>
                              {data.expired.map((line) => (
                                <tr key={`${line.batchId}|${line.location.id}`}>
                                  <Td>{product(line)}</Td>
                                  <Td>
                                    <Link to={`/batches/${line.batchId}`} className={textLink}>
                                      {line.batchNo}
                                    </Link>
                                  </Td>
                                  <Td>{formatExpiry({ date: line.expiryDate, precision: line.expiryPrecision })}</Td>
                                  <Td>
                                    {location(line)}
                                    {line.location.kind !== 'quarantine' && (
                                      <>
                                        {' '}
                                        <Badge tone="danger">{t('expiry.notQuarantined')}</Badge>
                                      </>
                                    )}
                                  </Td>
                                  <Td numeric>{line.quantity}</Td>
                                  {withCost && <Td numeric>{money(line.value)}</Td>}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </section>
                  )}
                </>
              );
            }}
          </QueryState>
        )}
      </section>
    </PageContainer>
  );
}
