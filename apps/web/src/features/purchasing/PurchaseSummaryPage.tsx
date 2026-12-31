import { PURCHASE_SUMMARY_GROUPS, type PurchaseSummary, type PurchaseSummaryGroup } from '@pms/shared';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { QueryState } from '../../components/QueryState.js';
import { ReportActions } from '../../components/ReportActions.js';
import { ReportNote } from '../../components/ReportNote.js';
import {
  EmptyState,
  Field,
  PageContainer,
  PageHeader,
  Select,
  Table,
  Td,
  Th,
  TotalRow,
} from '../../components/ui/index.js';
import { textLink } from '../../components/ui/styles.js';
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('purchaseSummary.title')}</span>}
          description={t('purchaseSummary.explain')}
        />
        <ReportPeriodFields period={period} branchCode="" scopes={false}>
          <Field label={t('purchaseSummary.groupBy')}>
            <Select value={by} onChange={(event) => setBy(event.target.value as PurchaseSummaryGroup)}>
              {PURCHASE_SUMMARY_GROUPS.map((group) => (
                <option key={group} value={group}>
                  {t(`purchaseSummary.groups.${group}`)}
                </option>
              ))}
            </Select>
          </Field>
        </ReportPeriodFields>
        {query === null ? (
          <p className="m-0 text-body text-text-muted">{t('report.chooseRange')}</p>
        ) : (
          <QueryState query={summary}>
            {(found) =>
              found.rows.length === 0 ? (
                <EmptyState message={t('purchaseSummary.none')} />
              ) : (
                <>
                  <ReportActions
                    file={`purchases-by-${found.by}-${found.from}-${found.to}`}
                    sheet={() => summarySheet(t, found)}
                  />
                  <Table>
                    <thead>
                      <tr>
                        <Th>{t(`purchaseSummary.groups.${found.by}`)}</Th>
                        <Th numeric>{t('purchaseSummary.receipts')}</Th>
                        <Th numeric>{t('purchaseSummary.paidBaseUnits')}</Th>
                        <Th numeric>{t('purchaseSummary.bonusBaseUnits')}</Th>
                        <Th numeric>{t('purchaseSummary.paidTotal')}</Th>
                        <Th numeric>{t('purchaseSummary.returnedValue')}</Th>
                        <Th numeric>{t('purchaseSummary.netTotal')}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {found.rows.map((row) => (
                        <tr key={row.id}>
                          <Td>
                            <Link
                              to={`/purchase-history?${new URLSearchParams({ [found.by]: row.id, from: found.from, to: found.to })}`}
                              className={textLink}
                            >
                              {row.name}
                            </Link>{' '}
                            <span className="text-small text-text-muted">{row.code}</span>
                          </Td>
                          <Td numeric>{row.receipts}</Td>
                          <Td numeric>{row.paidBaseUnits}</Td>
                          <Td numeric>{row.bonusBaseUnits || ''}</Td>
                          <Td numeric>{money(row.paidTotal)}</Td>
                          <Td numeric>{row.returns > 0 ? money(row.returnedValue) : ''}</Td>
                          <Td numeric>{money(row.netTotal)}</Td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <TotalRow>
                        <Th scope="row">{t('purchaseSummary.total')}</Th>
                        <Td numeric>{found.totals.receipts}</Td>
                        <Td numeric>{found.totals.paidBaseUnits}</Td>
                        <Td numeric>{found.totals.bonusBaseUnits || ''}</Td>
                        <Td numeric>{money(found.totals.paidTotal)}</Td>
                        <Td numeric>{found.totals.returns > 0 ? money(found.totals.returnedValue) : ''}</Td>
                        <Td numeric>{money(found.totals.netTotal)}</Td>
                      </TotalRow>
                    </tfoot>
                  </Table>
                  <ReportNote>{t('purchaseSummary.note')}</ReportNote>
                </>
              )
            }
          </QueryState>
        )}
      </section>
    </PageContainer>
  );
}
