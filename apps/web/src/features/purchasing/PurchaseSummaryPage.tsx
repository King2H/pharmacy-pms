import { PURCHASE_SUMMARY_GROUPS, type PurchaseSummary, type PurchaseSummaryGroup } from '@pms/shared';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { ReportActions } from '../../components/ReportActions.js';
import { ReportPeriodFields, useReportPeriod } from '../../components/ReportPeriod.js';
import type { SheetData } from '../../lib/xlsx.js';
import { birr } from './labels.js';
import { usePurchaseSummary } from './queries.js';

type Figures = PurchaseSummary['totals'];
const figures = (row: Figures) => [
  String(row.receipts),
  String(row.paidBaseUnits),
  String(row.bonusBaseUnits),
  row.paidTotal,
  String(row.returnedBaseUnits),
  row.returnedValue,
  row.netTotal,
];

/** The summary as one sheet, figures as numbers, with the totals as its last row. */
function summarySheet(t: TFunction, summary: PurchaseSummary): SheetData {
  return {
    name: t('purchaseSummary.sheet'),
    rows: [
      [
        t('purchaseSummary.code'),
        t(`purchaseSummary.groups.${summary.by}`),
        t('purchaseSummary.receipts'),
        t('purchaseSummary.paidBaseUnits'),
        t('purchaseSummary.bonusBaseUnits'),
        t('purchaseSummary.paidTotal'),
        t('purchaseSummary.returnedBaseUnits'),
        t('purchaseSummary.returnedValue'),
        t('purchaseSummary.netTotal'),
      ],
      ...summary.rows.map((row) => [row.code, row.name, ...figures(row)]),
      ['', t('purchaseSummary.total'), ...figures(summary.totals)],
    ],
    numberColumns: [2, 3, 4, 5, 6, 7, 8],
    widths: [12, 30, 10, 12, 12, 14, 12, 14, 14],
  };
}

/**
 * What the branch bought in a period, by supplier or by product (#140), with what went back to suppliers: a row per
 * supplier or product, largest net first, each opening its lines in the purchase history for the same days.
 */
export function PurchaseSummaryPage() {
  const { t, i18n } = useTranslation();
  const period = useReportPeriod();
  const [by, setBy] = useState<PurchaseSummaryGroup>('supplier');
  const query = period.query && { from: period.query.from, to: period.query.to, by };
  const summary = usePurchaseSummary(query);
  const money = (amount: string) => birr(amount, i18n.language);
  return (
    <section aria-labelledby="page-title">
      <h1 id="page-title">{t('purchaseSummary.title')}</h1>
      <p className="muted">{t('purchaseSummary.explain')}</p>
      <ReportPeriodFields period={period} branchCode="" scopes={false}>
        <label>
          {t('purchaseSummary.groupBy')}
          <select value={by} onChange={(event) => setBy(event.target.value as PurchaseSummaryGroup)}>
            {PURCHASE_SUMMARY_GROUPS.map((group) => (
              <option key={group} value={group}>
                {t(`purchaseSummary.groups.${group}`)}
              </option>
            ))}
          </select>
        </label>
      </ReportPeriodFields>
      {query === null ? (
        <p className="muted">{t('report.chooseRange')}</p>
      ) : (
        <QueryState query={summary}>
          {(found) =>
            found.rows.length === 0 ? (
              <p className="muted">{t('purchaseSummary.none')}</p>
            ) : (
              <>
                <ReportActions
                  file={`purchases-by-${found.by}-${found.from}-${found.to}`}
                  sheet={() => summarySheet(t, found)}
                />
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{t(`purchaseSummary.groups.${found.by}`)}</th>
                      <th scope="col" className="number">
                        {t('purchaseSummary.receipts')}
                      </th>
                      <th scope="col" className="number">
                        {t('purchaseSummary.paidBaseUnits')}
                      </th>
                      <th scope="col" className="number">
                        {t('purchaseSummary.bonusBaseUnits')}
                      </th>
                      <th scope="col" className="number">
                        {t('purchaseSummary.paidTotal')}
                      </th>
                      <th scope="col" className="number">
                        {t('purchaseSummary.returnedValue')}
                      </th>
                      <th scope="col" className="number">
                        {t('purchaseSummary.netTotal')}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {found.rows.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <Link
                            to={`/purchase-history?${new URLSearchParams({ [found.by]: row.id, from: found.from, to: found.to })}`}
                          >
                            {row.name}
                          </Link>{' '}
                          <span className="muted">{row.code}</span>
                        </td>
                        <td className="number">{row.receipts}</td>
                        <td className="number">{row.paidBaseUnits}</td>
                        <td className="number">{row.bonusBaseUnits || ''}</td>
                        <td className="number">{money(row.paidTotal)}</td>
                        <td className="number">{row.returns > 0 ? money(row.returnedValue) : ''}</td>
                        <td className="number">{money(row.netTotal)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr>
                      <th scope="row">{t('purchaseSummary.total')}</th>
                      <td className="number">{found.totals.receipts}</td>
                      <td className="number">{found.totals.paidBaseUnits}</td>
                      <td className="number">{found.totals.bonusBaseUnits || ''}</td>
                      <td className="number">{money(found.totals.paidTotal)}</td>
                      <td className="number">{found.totals.returns > 0 ? money(found.totals.returnedValue) : ''}</td>
                      <td className="number">{money(found.totals.netTotal)}</td>
                    </tr>
                  </tfoot>
                </table>
                <p className="muted">{t('purchaseSummary.note')}</p>
              </>
            )
          }
        </QueryState>
      )}
    </section>
  );
}
