import type { PurchaseHistoryQuery } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useSearchParams } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { useSignedIn } from '../auth/index.js';
import { SupplierPicker, useSupplier, type PickedSupplier } from '../suppliers/index.js';
import { birr } from './labels.js';
import { usePurchaseHistory } from './queries.js';

const PAGE_SIZE = 50;
const FILTERS = ['product', 'supplier', 'from', 'to'] as const;

/**
 * What the branch bought (#55, FR-PUR-6): every posted receipt line, by product, supplier and period, with the cost
 * of one base unit. The filters live in the address, so the product page can link to its own purchases.
 */
export function PurchaseHistoryPage() {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('page')) || 1);
  const query: Partial<PurchaseHistoryQuery> = { page, pageSize: PAGE_SIZE };
  if (params.get('product')) query.productId = params.get('product') as string;
  if (params.get('supplier')) query.supplierId = params.get('supplier') as string;
  if (params.get('from')) query.from = params.get('from') as string;
  if (params.get('to')) query.to = params.get('to') as string;
  const history = usePurchaseHistory(query);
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

  return (
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('purchaseHistory.title')}</h1>
      </div>
      <div className="filters" role="search" aria-label={t('purchaseHistory.filters')}>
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
        <DateField label={t('purchaseHistory.from')} value={params.get('from')} onChange={(from) => update({ from })} />
        <DateField label={t('purchaseHistory.to')} value={params.get('to')} onChange={(to) => update({ to })} />
        {FILTERS.some((key) => params.get(key)) && (
          <button type="button" className="link" onClick={() => setParams(new URLSearchParams())}>
            {t('purchaseHistory.clear')}
          </button>
        )}
      </div>
      <QueryState query={history}>
        {({ lines, total, paidTotal }) =>
          lines.length === 0 ? (
            <p className="muted">{t('purchaseHistory.none')}</p>
          ) : (
            <>
              <p>{t('purchaseHistory.summary', { count: total, amount: birr(paidTotal, i18n.language) })}</p>
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('purchaseHistory.date')}</th>
                    <th scope="col">{t('purchaseHistory.receipt')}</th>
                    <th scope="col">{t('purchaseHistory.supplier')}</th>
                    <th scope="col">{t('purchaseHistory.product')}</th>
                    <th scope="col">{t('purchaseHistory.quantity')}</th>
                    <th scope="col">{t('purchaseHistory.unitCost')}</th>
                    <th scope="col">{t('purchaseHistory.lineTotal')}</th>
                    <th scope="col">{t('purchaseHistory.baseUnitCost')}</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line) => {
                    const unit = i18n.language === 'am' && line.unit.nameAm ? line.unit.nameAm : line.unit.nameEn;
                    return (
                      <tr key={`${line.receiptId}-${line.batchNo}-${line.unit.id}`}>
                        <td>
                          <DateText value={line.postedDate} />
                        </td>
                        <td>
                          <Link to={`/goods-receipts/${line.receiptId}`}>{line.receiptNumber}</Link>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="link"
                            aria-label={t('purchaseHistory.onlySupplier', { name: line.supplier.name })}
                            onClick={() => update({ supplier: line.supplier.id })}
                          >
                            {line.supplier.name}
                          </button>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="link"
                            aria-label={t('purchaseHistory.onlyProduct', { name: line.product.brandName })}
                            onClick={() => update({ product: line.product.id })}
                          >
                            {line.product.brandName}
                          </button>
                        </td>
                        <td>
                          {t('purchaseHistory.quantityOf', { count: line.paidQty, unit })}
                          {line.bonusQty > 0 && (
                            <span className="muted"> {t('purchaseHistory.bonus', { count: line.bonusQty })}</span>
                          )}
                        </td>
                        <td>{birr(line.unitCost, i18n.language)}</td>
                        <td>{birr(line.lineTotal, i18n.language)}</td>
                        <td>{birr(line.baseUnitCost, i18n.language, 4)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {total > PAGE_SIZE && (
                <nav className="pager" aria-label={t('purchaseHistory.pages')}>
                  <button type="button" disabled={page === 1} onClick={() => update({ page: String(page - 1) })}>
                    {t('purchaseHistory.previous')}
                  </button>
                  <span>{t('purchaseHistory.page', { page, pages: Math.ceil(total / PAGE_SIZE) })}</span>
                  <button
                    type="button"
                    disabled={page * PAGE_SIZE >= total}
                    onClick={() => update({ page: String(page + 1) })}
                  >
                    {t('purchaseHistory.next')}
                  </button>
                </nav>
              )}
            </>
          )
        }
      </QueryState>
    </section>
  );
}
