import { Money, type DisposalSummary } from '@pms/shared';
import type { TFunction } from 'i18next';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { allPages, ReportActions } from '../../components/ReportActions.js';
import { ReportPeriodFields, useReportPeriod } from '../../components/ReportPeriod.js';
import { Button, ButtonLink, EmptyState, PageContainer, PageHeader, Table, Td, Th } from '../../components/ui/index.js';
import { textLink } from '../../components/ui/styles.js';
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('disposals.title')}</span>}
          description={t('disposals.explain')}
          actions={
            permissions.includes('inventory.dispose') && (
              <ButtonLink to="/disposals/new" variant="primary" icon={Plus}>
                {t('disposals.add')}
              </ButtonLink>
            )
          }
        />
        <ReportPeriodFields period={period} branchCode="" scopes={false} onChange={() => setPage(1)} />
        {range === null ? (
          <p className="m-0 text-body text-text-muted">{t('report.chooseRange')}</p>
        ) : (
          <QueryState query={disposals}>
            {({ disposals: list, total, totals }) =>
              list.length === 0 ? (
                <EmptyState message={t('disposals.noneInPeriod')} />
              ) : (
                <>
                  <p role="status" className="mt-0 mb-4 text-body text-text">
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
                  <Table>
                    <thead>
                      <tr>
                        <Th>{t('disposals.number')}</Th>
                        <Th>{t('disposals.disposedOn')}</Th>
                        <Th>{t('disposals.method')}</Th>
                        <Th>{t('disposals.authorityReference')}</Th>
                        <Th numeric>{t('disposals.baseUnits')}</Th>
                        <Th numeric>{t('disposals.value')}</Th>
                        <Th>{t('disposals.createdBy')}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.map((disposal) => (
                        <tr key={disposal.id}>
                          <Td>
                            <Link to={`/disposals/${disposal.id}`} className={textLink}>
                              {disposal.number}
                            </Link>
                          </Td>
                          <Td>
                            <DateText value={disposal.disposedOn} />
                          </Td>
                          <Td>{t(`disposals.methods.${disposal.method}`)}</Td>
                          <Td>{disposal.authorityReference ?? t('common.none')}</Td>
                          <Td numeric>{disposal.quantity}</Td>
                          <Td numeric>{disposal.value === null ? '—' : Money.of(disposal.value).format(language)}</Td>
                          <Td>{disposal.createdBy ?? t('common.none')}</Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                  {total > PAGE_SIZE && (
                    <nav
                      className="mb-6 flex flex-wrap items-center gap-3 print:hidden"
                      aria-label={t('disposals.pages')}
                    >
                      <Button disabled={page === 1} onClick={() => setPage(page - 1)}>
                        {t('disposals.previous')}
                      </Button>
                      <span>{t('disposals.page', { page, pages: Math.ceil(total / PAGE_SIZE) })}</span>
                      <Button disabled={page * PAGE_SIZE >= total} onClick={() => setPage(page + 1)}>
                        {t('disposals.next')}
                      </Button>
                    </nav>
                  )}
                </>
              )
            }
          </QueryState>
        )}
      </section>
    </PageContainer>
  );
}
