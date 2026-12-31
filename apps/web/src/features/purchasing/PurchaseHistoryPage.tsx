import {
  ethiopianFiscalYear,
  type PnlPeriodChoice,
  type PurchaseHistoryLine,
  type PurchaseHistoryQuery,
} from '@pms/shared';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { allPages, ReportActions } from '../../components/ReportActions.js';
import { ReportPeriodFields, useReportPeriod } from '../../components/ReportPeriod.js';
import { Button, EmptyState, FilterBar, PageContainer, PageHeader, Table, Td, Th } from '../../components/ui/index.js';
import { linkButton, textLink } from '../../components/ui/styles.js';
import { today } from '../../lib/dates.js';
import type { SheetData } from '../../lib/xlsx.js';
import { useSignedIn } from '../auth/index.js';
import { SupplierPicker, useSupplier, type PickedSupplier } from '../suppliers/index.js';
import { birr } from './labels.js';
import { purchaseHistoryApi } from './api.js';
import { usePurchaseHistory } from './queries.js';

const PAGE_SIZE = 50;
const FILTERS = ['product', 'supplier'] as const;

/** The lines as one sheet, figures as numbers. */
function historySheet(t: TFunction, lines: PurchaseHistoryLine[], language: string): SheetData {
  return {
    name: t('purchaseHistory.sheet'),
    rows: [
      [
        t('purchaseHistory.date'),
        t('purchaseHistory.receipt'),
        t('purchaseHistory.supplier'),
        t('purchaseHistory.product'),
        t('purchaseHistory.batch'),
        t('purchaseHistory.unit'),
        t('purchaseHistory.paidQty'),
        t('purchaseHistory.bonusQty'),
        t('purchaseHistory.unitCost'),
        t('purchaseHistory.lineTotal'),
        t('purchaseHistory.baseUnitCost'),
      ],
      ...lines.map((line) => [
        line.postedDate,
        line.receiptNumber,
        line.supplier.name,
        line.product.brandName,
        line.batchNo,
        language === 'am' && line.unit.nameAm ? line.unit.nameAm : line.unit.nameEn,
        String(line.paidQty),
        String(line.bonusQty),
        line.unitCost,
        line.lineTotal,
        line.baseUnitCost,
      ]),
    ],
    numberColumns: [6, 7, 8, 9, 10],
    widths: [12, 22, 24, 24, 14, 10, 8, 8, 12, 14, 12],
  };
}

/**
 * What the branch bought (#55, FR-PUR-6): every posted receipt line, by product, supplier and period, with the cost
 * of one base unit, for a period chosen in either calendar (#140): this month, or this fiscal year when opened on one
 * product or supplier. The product and supplier live in the address, so the product page can link to its own
 * purchases; a first and last day there open the page on that range.
 */
export function PurchaseHistoryPage() {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const [initial] = useState<PnlPeriodChoice | undefined>(() => {
    const from = params.get('from');
    const to = params.get('to');
    if (from && to) return { kind: 'range', from, to };
    if (params.get('product') || params.get('supplier')) {
      return { kind: 'fiscal_year', year: ethiopianFiscalYear(today()).year };
    }
    return undefined;
  });
  const period = useReportPeriod(initial);
  const filters: Partial<PurchaseHistoryQuery> = {};
  if (params.get('product')) filters.productId = params.get('product') as string;
  if (params.get('supplier')) filters.supplierId = params.get('supplier') as string;
  if (period.query) {
    filters.from = period.query.from;
    filters.to = period.query.to;
  }
  const history = usePurchaseHistory({ ...filters, page, pageSize: PAGE_SIZE });
  // Suppliers are listed for those who manage them; anyone can still filter by clicking a supplier below.
  const canListSuppliers = permissions.includes('purchasing.manage') || permissions.includes('finance.manage');
  const supplierId = params.get('supplier') ?? undefined;
  // The supplier kept in the address is read back by id; one just picked is shown at once.
  const [picked, setPicked] = useState<PickedSupplier | null>(null);
  const supplier = useSupplier(canListSuppliers && picked?.id !== supplierId ? supplierId : undefined);

  const update = (changes: Partial<Record<(typeof FILTERS)[number] | 'page', string | null>>) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      if (!('page' in changes)) next.delete('page');
      return next;
    });

  const filtered = FILTERS.some((key) => params.get(key));
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader title={<span id="page-title">{t('purchaseHistory.title')}</span>} />
        {(canListSuppliers || filtered) && (
          <FilterBar role="search" label={t('purchaseHistory.filters')}>
            {canListSuppliers && (
              <SupplierPicker
                label={t('purchaseHistory.supplier')}
                status="all"
                clearable
                value={[picked, supplier.data].find((s) => s && s.id === supplierId) ?? null}
                onChange={(chosen) => {
                  setPicked(chosen);
                  update({ supplier: chosen?.id ?? null });
                }}
              />
            )}
            {filtered && (
              <button
                type="button"
                className={`self-center justify-self-start ${linkButton}`}
                onClick={() => setParams(new URLSearchParams())}
              >
                {t('purchaseHistory.clear')}
              </button>
            )}
          </FilterBar>
        )}
        <ReportPeriodFields period={period} branchCode="" scopes={false} onChange={() => update({ page: null })} />
        {period.query === null ? (
          <p className="m-0 text-body text-text-muted">{t('report.chooseRange')}</p>
        ) : (
          <QueryState query={history}>
            {({ lines, total, paidTotal }) =>
              lines.length === 0 ? (
                <EmptyState message={t('purchaseHistory.none')} />
              ) : (
                <>
                  <p className="mt-0 mb-4 text-body text-text">
                    {t('purchaseHistory.summary', { count: total, amount: birr(paidTotal, i18n.language) })}
                  </p>
                  <ReportActions
                    file={`purchase-history-${filters.from}-${filters.to}`}
                    sheet={async () =>
                      historySheet(
                        t,
                        await allPages(async (n) => {
                          const found = await purchaseHistoryApi.list({ ...filters, page: n, pageSize: 200 });
                          return { items: found.lines, total: found.total };
                        }),
                        i18n.language,
                      )
                    }
                  />
                  <Table>
                    <thead>
                      <tr>
                        <Th>{t('purchaseHistory.date')}</Th>
                        <Th>{t('purchaseHistory.receipt')}</Th>
                        <Th>{t('purchaseHistory.supplier')}</Th>
                        <Th>{t('purchaseHistory.product')}</Th>
                        <Th>{t('purchaseHistory.quantity')}</Th>
                        <Th numeric>{t('purchaseHistory.unitCost')}</Th>
                        <Th numeric>{t('purchaseHistory.lineTotal')}</Th>
                        <Th numeric>{t('purchaseHistory.baseUnitCost')}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((line) => {
                        const unit = i18n.language === 'am' && line.unit.nameAm ? line.unit.nameAm : line.unit.nameEn;
                        return (
                          <tr key={`${line.receiptId}-${line.batchNo}-${line.unit.id}`}>
                            <Td>
                              <DateText value={line.postedDate} />
                            </Td>
                            <Td>
                              <Link to={`/goods-receipts/${line.receiptId}`} className={textLink}>
                                {line.receiptNumber}
                              </Link>
                            </Td>
                            <Td>
                              <button
                                type="button"
                                className={linkButton}
                                aria-label={t('purchaseHistory.onlySupplier', { name: line.supplier.name })}
                                onClick={() => update({ supplier: line.supplier.id })}
                              >
                                {line.supplier.name}
                              </button>
                            </Td>
                            <Td>
                              <button
                                type="button"
                                className={linkButton}
                                aria-label={t('purchaseHistory.onlyProduct', { name: line.product.brandName })}
                                onClick={() => update({ product: line.product.id })}
                              >
                                {line.product.brandName}
                              </button>
                            </Td>
                            <Td>
                              {t('purchaseHistory.quantityOf', { count: line.paidQty, unit })}
                              {line.bonusQty > 0 && (
                                <span className="text-text-muted">
                                  {' '}
                                  {t('purchaseHistory.bonus', { count: line.bonusQty })}
                                </span>
                              )}
                            </Td>
                            <Td numeric>{birr(line.unitCost, i18n.language)}</Td>
                            <Td numeric>{birr(line.lineTotal, i18n.language)}</Td>
                            <Td numeric>{birr(line.baseUnitCost, i18n.language, 4)}</Td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </Table>
                  {total > PAGE_SIZE && (
                    <nav className="mb-6 flex flex-wrap items-center gap-3" aria-label={t('purchaseHistory.pages')}>
                      <Button disabled={page === 1} onClick={() => update({ page: String(page - 1) })}>
                        {t('purchaseHistory.previous')}
                      </Button>
                      <span>{t('purchaseHistory.page', { page, pages: Math.ceil(total / PAGE_SIZE) })}</span>
                      <Button disabled={page * PAGE_SIZE >= total} onClick={() => update({ page: String(page + 1) })}>
                        {t('purchaseHistory.next')}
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
