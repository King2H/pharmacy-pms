import { Money, type DisposalSummary } from '@pms/shared';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { allPages, ReportActions } from '../../components/ReportActions.js';
import { ReportPeriodFields, useReportPeriod } from '../../components/ReportPeriod.js';
import type { SheetData } from '../../lib/xlsx.js';
import { useSignedIn } from '../auth/index.js';
import { disposalsApi } from './api.js';
import { useDisposals } from './queries.js';

const PAGE_SIZE = 50;

/** The disposals as one sheet, figures as numbers; the value only for those who see costs. */
function disposalsSheet(t: TFunction, list: DisposalSummary[], withCost: boolean): SheetData {
  return {
    name: t('disposals.sheet'),
    rows: [
      [
        t('disposals.number'),
        t('disposals.disposedOn'),
        t('disposals.method'),
        t('disposals.authorityReference'),
        t('disposals.baseUnits'),
        ...(withCost ? [t('disposals.value')] : []),
        t('disposals.createdBy'),
      ],
      ...list.map((disposal) => [
        disposal.number,
        disposal.disposedOn,
        t(`disposals.methods.${disposal.method}`),
        disposal.authorityReference ?? '',
        String(disposal.quantity),
        ...(withCost ? [disposal.value ?? ''] : []),
        disposal.createdBy ?? '',
      ]),
    ],
    numberColumns: withCost ? [4, 5] : [4],
    widths: [24, 12, 16, 20, 10, 14, 20],
  };
}

/**
 * The branch's disposals (#68), newest first, for a period chosen in either calendar (#140), with what they took
 * out in all; values only for those who see costs.
 */
export function DisposalsPage() {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const period = useReportPeriod();
  const [page, setPage] = useState(1);
  const range = period.query && { from: period.query.from, to: period.query.to };
  const disposals = useDisposals({ ...range, page, pageSize: PAGE_SIZE }, range !== null);
  const language = i18n.language === 'am' ? 'am' : 'en';
  return (
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('disposals.title')}</h1>
        {permissions.includes('inventory.dispose') && (
          <Link className="button primary" to="/disposals/new">
            {t('disposals.add')}
          </Link>
        )}
      </div>
      <p className="muted">{t('disposals.explain')}</p>
      <ReportPeriodFields period={period} branchCode="" scopes={false} onChange={() => setPage(1)} />
      {range === null ? (
        <p className="muted">{t('report.chooseRange')}</p>
      ) : (
        <QueryState query={disposals}>
          {({ disposals: list, total, totals }) =>
            list.length === 0 ? (
              <p className="muted">{t('disposals.noneInPeriod')}</p>
            ) : (
              <>
                <p role="status">
                  {t('disposals.inPeriod', { count: total, units: totals.quantity })}
                  {totals.value !== null && ` · ${Money.of(totals.value).format(language)}`}
                </p>
                <ReportActions
                  file={`disposals-${range.from}-${range.to}`}
                  sheet={async () =>
                    disposalsSheet(
                      t,
                      await allPages(async (n) => {
                        const found = await disposalsApi.list({ ...range, page: n, pageSize: 200 });
                        return { items: found.disposals, total: found.total };
                      }),
                      totals.value !== null,
                    )
                  }
                />
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{t('disposals.number')}</th>
                      <th scope="col">{t('disposals.disposedOn')}</th>
                      <th scope="col">{t('disposals.method')}</th>
                      <th scope="col">{t('disposals.authorityReference')}</th>
                      <th scope="col" className="number">
                        {t('disposals.baseUnits')}
                      </th>
                      <th scope="col" className="number">
                        {t('disposals.value')}
                      </th>
                      <th scope="col">{t('disposals.createdBy')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((disposal) => (
                      <tr key={disposal.id}>
                        <td>
                          <Link to={`/disposals/${disposal.id}`}>{disposal.number}</Link>
                        </td>
                        <td>
                          <DateText value={disposal.disposedOn} />
                        </td>
                        <td>{t(`disposals.methods.${disposal.method}`)}</td>
                        <td>{disposal.authorityReference ?? t('common.none')}</td>
                        <td className="number">{disposal.quantity}</td>
                        <td className="number">
                          {disposal.value === null ? '—' : Money.of(disposal.value).format(language)}
                        </td>
                        <td>{disposal.createdBy ?? t('common.none')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {total > PAGE_SIZE && (
                  <nav className="pager no-print" aria-label={t('disposals.pages')}>
                    <button type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>
                      {t('disposals.previous')}
                    </button>
                    <span>{t('disposals.page', { page, pages: Math.ceil(total / PAGE_SIZE) })}</span>
                    <button type="button" disabled={page * PAGE_SIZE >= total} onClick={() => setPage(page + 1)}>
                      {t('disposals.next')}
                    </button>
                  </nav>
                )}
              </>
            )
          }
        </QueryState>
      )}
    </section>
  );
}
