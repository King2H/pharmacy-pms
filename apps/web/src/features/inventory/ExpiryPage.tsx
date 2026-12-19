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
import type { SheetData } from '../../lib/xlsx.js';
import { useSignedIn } from '../auth/index.js';
import { monthName } from './expiryText.js';
import { useExpiryReport } from './queries.js';

/** How urgent a lot is, by its threshold: the shortest is urgent, the longest only worth watching. */
function urgency(threshold: number | null, thresholds: readonly number[]): 'urgent' | 'soon' | 'watch' {
  if (threshold === null || threshold === Math.min(...thresholds)) return 'urgent';
  return threshold === Math.max(...thresholds) ? 'watch' : 'soon';
}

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
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">
          {month
            ? t('expiry.monthTitle', { month: monthName(month, language) })
            : inPeriod
              ? t('expiry.periodTitle')
              : t('expiry.title')}
        </h1>
        <Link className="button" to={month ? '/expiry' : '/expiry/calendar'}>
          {month ? t('expiry.backToList') : t('expiry.calendar')}
        </Link>
      </div>
      {!month && <p className="muted">{t('expiry.explain')}</p>}
      {!month && (
        <div className="filters no-print">
          <label>
            {t('expiry.view')}
            <select value={view} onChange={(event) => setView(event.target.value as 'thresholds' | 'period')}>
              <option value="thresholds">{t('expiry.views.thresholds')}</option>
              <option value="period">{t('expiry.views.period')}</option>
            </select>
          </label>
        </div>
      )}
      {inPeriod && <ReportPeriodFields period={period} branchCode="" scopes={false} />}
      {query === null ? (
        <p className="muted">{t('report.chooseRange')}</p>
      ) : (
        <QueryState query={report}>
          {(data) => {
            const withCost = data.totals.expired.value !== null;
            const card = (key: string, label: string, total: ExpiryTotal, tone: string, href?: string) => (
              <div key={key} className={`stat-card ${tone}`}>
                <span className="stat-label">{label}</span>
                <strong className="stat-value">{t('expiry.lots', { count: total.lots })}</strong>
                <span className="muted">
                  {t('expiry.units', { count: total.quantity })}
                  {withCost && ` · ${money(total.value)}`}
                </span>
                {href && total.lots > 0 && <a href={href}>{t('expiry.review')}</a>}
              </div>
            );
            return (
              <>
                <ReportActions
                  file={
                    data.period ? `expiry-${data.period.from}-${data.period.to}` : `expiry-${data.month ?? data.today}`
                  }
                  disabled={data.near.length + data.expired.length === 0}
                  sheet={() => expirySheet(t, data, language)}
                />
                {!narrowed && (
                  <div className="stat-cards" role="group" aria-label={t('expiry.summary')}>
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
                  <p className="muted">
                    {month ? t('expiry.noneInMonth') : inPeriod ? t('expiry.noneInPeriod') : t('expiry.none')}
                  </p>
                ) : (
                  <table>
                    <caption className="visually-hidden">{t('expiry.title')}</caption>
                    <thead>
                      <tr>
                        <th scope="col">{t('expiry.product')}</th>
                        <th scope="col">{t('expiry.batch')}</th>
                        <th scope="col">{t('expiry.expires')}</th>
                        <th scope="col">{t('expiry.location')}</th>
                        <th scope="col" className="number">
                          {t('expiry.quantity')}
                        </th>
                        {withCost && (
                          <th scope="col" className="number">
                            {t('expiry.worth')}
                          </th>
                        )}
                        <th scope="col">{t('expiry.actions')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.near.map((line) => (
                        <tr key={`${line.batchId}|${line.location.id}`}>
                          <td>{product(line)}</td>
                          <td>
                            <Link to={`/batches/${line.batchId}`}>{line.batchNo}</Link>
                            {line.batchStatus !== 'ok' && (
                              <span className="muted"> · {t(`batches.statuses.${line.batchStatus}`)}</span>
                            )}
                          </td>
                          <td className="nowrap">
                            {formatExpiry({ date: line.expiryDate, precision: line.expiryPrecision })}{' '}
                            <span className={`badge ${urgency(line.threshold, data.thresholds)}`}>
                              {t('expiry.daysLeft', { count: line.daysLeft })}
                            </span>
                          </td>
                          <td>{location(line)}</td>
                          <td className="number">{line.quantity}</td>
                          {withCost && <td className="number">{money(line.value)}</td>}
                          <td>
                            {line.actions.length === 0 ? (
                              <span className="muted">—</span>
                            ) : (
                              <ul className="chips" aria-label={t('expiry.actions')}>
                                {line.actions.map((action) => (
                                  <li key={action} className="chip" title={t(`expiry.actionHelp.${action}`)}>
                                    {t(`expiry.actionNames.${action}`)}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
                {!narrowed && (
                  <section aria-labelledby="expired" className="expiry-expired">
                    <h2 id="expired">{t('expiry.expiredTitle')}</h2>
                    <p className="muted">{t('expiry.expiredExplain')}</p>
                    {data.expired.length > 0 && (canReturn || canDispose) && (
                      <p className="no-print">
                        {canReturn && (
                          <Link className="button" to="/supplier-returns/new">
                            {t('expiry.returnToSupplier')}
                          </Link>
                        )}{' '}
                        {canDispose && (
                          <Link className="button" to="/disposals/new">
                            {t('expiry.dispose')}
                          </Link>
                        )}
                      </p>
                    )}
                    {data.expired.length === 0 ? (
                      <p className="muted">{t('expiry.noneExpired')}</p>
                    ) : (
                      <table>
                        <thead>
                          <tr>
                            <th scope="col">{t('expiry.product')}</th>
                            <th scope="col">{t('expiry.batch')}</th>
                            <th scope="col">{t('expiry.expiredOn')}</th>
                            <th scope="col">{t('expiry.location')}</th>
                            <th scope="col" className="number">
                              {t('expiry.quantity')}
                            </th>
                            {withCost && (
                              <th scope="col" className="number">
                                {t('expiry.worth')}
                              </th>
                            )}
                          </tr>
                        </thead>
                        <tbody>
                          {data.expired.map((line) => (
                            <tr key={`${line.batchId}|${line.location.id}`}>
                              <td>{product(line)}</td>
                              <td>
                                <Link to={`/batches/${line.batchId}`}>{line.batchNo}</Link>
                              </td>
                              <td>{formatExpiry({ date: line.expiryDate, precision: line.expiryPrecision })}</td>
                              <td>
                                {location(line)}
                                {line.location.kind !== 'quarantine' && (
                                  <span className="badge urgent"> {t('expiry.notQuarantined')}</span>
                                )}
                              </td>
                              <td className="number">{line.quantity}</td>
                              {withCost && <td className="number">{money(line.value)}</td>}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </section>
                )}
              </>
            );
          }}
        </QueryState>
      )}
    </section>
  );
}
