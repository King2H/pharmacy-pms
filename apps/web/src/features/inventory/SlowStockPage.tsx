import { formatExpiry, Money, type SlowStock, type SlowStockQuery, type SlowStockRow } from '@pms/shared';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { download } from '../../components/imports/importFile.js';
import { QueryState } from '../../components/QueryState.js';
import { ReportButtons } from '../../components/ReportButtons.js';
import { ReportPeriodFields, useReportPeriod } from '../../components/ReportPeriod.js';
import {
  EmptyState,
  Field,
  Input,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Th,
  TotalRow,
} from '../../components/ui/index.js';
import { textLink } from '../../components/ui/styles.js';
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
  const data = query === null ? undefined : report.data;
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('slowStock.title')}</span>}
          actions={data && <ReportButtons exportTo={(format) => exportReport(t, language, data, format)} />}
        />
        <ReportPeriodFields period={period} branchCode={branch.code}>
          <Field label={t('slowStock.days')}>
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              max={1095}
              value={days}
              placeholder={report.data ? String(report.data.days) : ''}
              onChange={(event) => setDays(event.target.value)}
            />
          </Field>
        </ReportPeriodFields>
        {query === null ? (
          <p className="m-0 text-body text-text-muted">{t('report.chooseRange')}</p>
        ) : (
          <QueryState query={report}>
            {(loaded) => (
              <>
                <p className="mt-0 mb-4 text-body text-text-muted">
                  {loaded.salesShare === null
                    ? t('slowStock.rule', { days: loaded.days })
                    : t('slowStock.ruleWithShare', { days: loaded.days, share: loaded.salesShare })}
                </p>
                <Rows report={loaded} language={language} />
              </>
            )}
          </QueryState>
        )}
      </section>
    </PageContainer>
  );
}

function Rows({ report, language }: { report: SlowStock; language: Language }) {
  const { t } = useTranslation();
  const costs = report.costsShown;
  const history = (row: SlowStockRow) =>
    `/stock-movements?${new URLSearchParams({ productId: row.product.id }).toString()}`;
  return (
    <Table caption={t('slowStock.caption', { date: report.to })}>
      <thead>
        <tr>
          <Th>{t('slowStock.product')}</Th>
          <Th>{t('slowStock.why')}</Th>
          <Th numeric>{t('slowStock.quantity')}</Th>
          {costs && <Th numeric>{t('slowStock.value')}</Th>}
          <Th>{t('slowStock.lastSale')}</Th>
          <Th numeric>{t('slowStock.daysWithoutSale')}</Th>
          <Th numeric>{t('slowStock.sold')}</Th>
          <Th numeric>{t('slowStock.daysOfCover')}</Th>
          <Th>{t('slowStock.nearestExpiry')}</Th>
        </tr>
      </thead>
      <tbody>
        {report.rows.length === 0 && (
          <tr>
            <Td colSpan={costs ? 9 : 8}>
              <EmptyState message={t('slowStock.empty')} />
            </Td>
          </tr>
        )}
        {report.rows.map((row) => (
          <tr key={row.product.id}>
            <Th scope="row">
              <Link to={history(row)} className={textLink}>
                {row.product.brandName}
              </Link>{' '}
              <span className="text-small font-normal text-text-muted">
                {row.product.internalCode} · {localName(row.category, language)}
              </span>
            </Th>
            <Td>{reasonsOf(t, row)}</Td>
            <Td numeric>{row.quantity}</Td>
            {costs && <Td numeric>{row.value && Money.of(row.value).format(language)}</Td>}
            <Td>{row.lastSaleDate ? <DateText value={row.lastSaleDate} /> : t('slowStock.never')}</Td>
            <Td numeric>{row.daysWithoutSale}</Td>
            <Td numeric>{row.soldInPeriod}</Td>
            <Td numeric>{row.daysOfCover ?? '—'}</Td>
            <Td>{formatExpiry(row.nearestExpiry)}</Td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <TotalRow>
          <Th scope="row" colSpan={2}>
            {t('slowStock.total', { count: report.totals.products })}
          </Th>
          <Td numeric>{report.totals.quantity}</Td>
          {costs && <Td numeric>{report.totals.value && Money.of(report.totals.value).format(language)}</Td>}
          <Td colSpan={5} />
        </TotalRow>
      </tfoot>
    </Table>
  );
}
