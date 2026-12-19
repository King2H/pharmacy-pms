import { formatExpiry, Money, type SlowStock, type SlowStockQuery, type SlowStockRow } from '@pms/shared';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { download } from '../../components/imports/importFile.js';
import { QueryState } from '../../components/QueryState.js';
import { ReportPeriodFields, useReportPeriod } from '../../components/ReportPeriod.js';
import { writeCsv } from '../../lib/csv.js';
import { writeXlsx } from '../../lib/xlsx.js';
import { useSignedIn } from '../auth/index.js';
import { localName } from '../catalogue/index.js';
import { useSlowStock } from './queries.js';

type Language = 'am' | 'en';

const reasonsOf = (t: TFunction, row: SlowStockRow) => row.reasons.map((r) => t(`slowStock.reasons.${r}`)).join(', ');

function sheetRows(t: TFunction, language: Language, report: SlowStock): string[][] {
  const costs = report.costsShown;
  return [
    [`${t('slowStock.title')}: ${report.from} – ${report.to}`],
    [
      t('slowStock.product'),
      t('slowStock.code'),
      t('slowStock.category'),
      t('slowStock.why'),
      t('slowStock.quantity'),
      ...(costs ? [t('slowStock.value')] : []),
      t('slowStock.lastSale'),
      t('slowStock.daysWithoutSale'),
      t('slowStock.sold'),
      t('slowStock.daysOfCover'),
      t('slowStock.nearestExpiry'),
    ],
    ...report.rows.map((row) => [
      row.product.brandName,
      row.product.internalCode,
      localName(row.category, language),
      reasonsOf(t, row),
      String(row.quantity),
      ...(costs ? [row.value ?? ''] : []),
      row.lastSaleDate ?? '',
      String(row.daysWithoutSale),
      String(row.soldInPeriod),
      row.daysOfCover === null ? '' : String(row.daysOfCover),
      row.nearestExpiry.date,
    ]),
    [
      t('slowStock.total', { count: report.totals.products }),
      '',
      '',
      '',
      String(report.totals.quantity),
      ...(costs ? [report.totals.value ?? ''] : []),
    ],
  ];
}

function exportReport(t: TFunction, language: Language, report: SlowStock, format: 'csv' | 'xlsx') {
  const name = `slow-stock-${report.from}-${report.to}-${report.scope}`;
  const data = sheetRows(t, language, report);
  if (format === 'csv') {
    download(`${name}.csv`, writeCsv(data), 'text/csv;charset=utf-8');
    return;
  }
  const costs = report.costsShown;
  const workbook = writeXlsx([
    {
      name: t('slowStock.sheet'),
      rows: data,
      numberColumns: costs ? [4, 5, 7, 8, 9] : [4, 6, 7, 8],
      widths: [30, 12, 18, 28, 10, ...(costs ? [14] : []), 12, 10, 10, 10, 12],
    },
  ]);
  download(`${name}.xlsx`, workbook, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
}

/**
 * `/slow-stock` (#137, FR-RPT-2): stock held at the end of the period that has gone too long without a sale, or sold
 * too little of it, with its value at cost (as the stock valuation values it), the days it would last and its nearest
 * expiry: what will expire unsold comes first. Each product opens its movement history.
 */
export function SlowStockPage() {
  const { t, i18n } = useTranslation();
  const { branch } = useSignedIn();
  const period = useReportPeriod();
  const [days, setDays] = useState('');
  const chosenDays = /^\d+$/.test(days) && Number(days) >= 1 && Number(days) <= 1095 ? Number(days) : undefined;
  const query: SlowStockQuery | null = period.query
    ? { ...period.query, ...(chosenDays ? { days: chosenDays } : {}) }
    : null;
  const report = useSlowStock(query);
  const language: Language = i18n.language === 'am' ? 'am' : 'en';
  return (
    <section aria-labelledby="page-title" className="slow-stock">
      <h1 id="page-title">{t('slowStock.title')}</h1>
      <ReportPeriodFields period={period} branchCode={branch.code}>
        <label>
          {t('slowStock.days')}
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={1095}
            value={days}
            placeholder={report.data ? String(report.data.days) : ''}
            onChange={(event) => setDays(event.target.value)}
          />
        </label>
      </ReportPeriodFields>
      {query === null ? (
        <p className="muted">{t('report.chooseRange')}</p>
      ) : (
        <QueryState query={report}>
          {(data) => (
            <>
              <p className="muted">
                {data.salesShare === null
                  ? t('slowStock.rule', { days: data.days })
                  : t('slowStock.ruleWithShare', { days: data.days, share: data.salesShare })}
              </p>
              <p className="actions no-print">
                <button type="button" onClick={() => exportReport(t, language, data, 'xlsx')}>
                  {t('report.export')}
                </button>{' '}
                <button type="button" onClick={() => exportReport(t, language, data, 'csv')}>
                  {t('report.exportCsv')}
                </button>{' '}
                <button type="button" onClick={() => window.print()}>
                  {t('report.print')}
                </button>
              </p>
              <Rows report={data} language={language} />
            </>
          )}
        </QueryState>
      )}
    </section>
  );
}

function Rows({ report, language }: { report: SlowStock; language: Language }) {
  const { t } = useTranslation();
  const costs = report.costsShown;
  const history = (row: SlowStockRow) =>
    `/stock-movements?${new URLSearchParams({ productId: row.product.id }).toString()}`;
  return (
    <div className="table-scroll">
      <table>
        <caption>{t('slowStock.caption', { date: report.to })}</caption>
        <thead>
          <tr>
            <th scope="col">{t('slowStock.product')}</th>
            <th scope="col">{t('slowStock.why')}</th>
            <th scope="col" className="number">
              {t('slowStock.quantity')}
            </th>
            {costs && (
              <th scope="col" className="number">
                {t('slowStock.value')}
              </th>
            )}
            <th scope="col">{t('slowStock.lastSale')}</th>
            <th scope="col" className="number">
              {t('slowStock.daysWithoutSale')}
            </th>
            <th scope="col" className="number">
              {t('slowStock.sold')}
            </th>
            <th scope="col" className="number">
              {t('slowStock.daysOfCover')}
            </th>
            <th scope="col">{t('slowStock.nearestExpiry')}</th>
          </tr>
        </thead>
        <tbody>
          {report.rows.length === 0 && (
            <tr>
              <td colSpan={costs ? 9 : 8} className="muted">
                {t('slowStock.empty')}
              </td>
            </tr>
          )}
          {report.rows.map((row) => (
            <tr key={row.product.id} className={row.reasons.includes('no_sale') ? 'warning' : undefined}>
              <th scope="row">
                <Link to={history(row)}>{row.product.brandName}</Link>{' '}
                <span className="muted">
                  {row.product.internalCode} · {localName(row.category, language)}
                </span>
              </th>
              <td>{reasonsOf(t, row)}</td>
              <td className="number">{row.quantity}</td>
              {costs && <td className="number">{row.value && Money.of(row.value).format(language)}</td>}
              <td>{row.lastSaleDate ? <DateText value={row.lastSaleDate} /> : t('slowStock.never')}</td>
              <td className="number">{row.daysWithoutSale}</td>
              <td className="number">{row.soldInPeriod}</td>
              <td className="number">{row.daysOfCover ?? '—'}</td>
              <td>{formatExpiry(row.nearestExpiry)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" colSpan={2}>
              {t('slowStock.total', { count: report.totals.products })}
            </th>
            <td className="number">{report.totals.quantity}</td>
            {costs && (
              <td className="number">
                <strong>{report.totals.value && Money.of(report.totals.value).format(language)}</strong>
              </td>
            )}
            <td colSpan={5} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
