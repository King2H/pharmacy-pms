import { GOODS_RECEIPT_STATUSES, type GoodsReceiptQuery } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { useSignedIn } from '../auth/index.js';
import { birr } from './labels.js';
import { useGoodsReceipts } from './queries.js';

const PAGE_SIZE = 50;
const FILTERS = ['all', ...GOODS_RECEIPT_STATUSES] as const;

/** The branch's goods receipts (#53), newest first; purchasing receives here, with or without an order. */
export function GoodsReceiptsPage() {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const [query, setQuery] = useState<Partial<GoodsReceiptQuery>>({ status: 'all', page: 1, pageSize: PAGE_SIZE });
  const receipts = useGoodsReceipts(query);
  return (
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('goodsReceipts.title')}</h1>
        {permissions.includes('purchasing.manage') && (
          <Link className="button primary" to="/goods-receipts/new">
            {t('goodsReceipts.add')}
          </Link>
        )}
      </div>
      <div className="filters" role="search" aria-label={t('goodsReceipts.filters')}>
        <SelectField
          label={t('goodsReceipts.status')}
          value={query.status}
          onChange={(event) =>
            setQuery((current) => ({
              ...current,
              status: event.target.value as GoodsReceiptQuery['status'],
              page: 1,
            }))
          }
        >
          {FILTERS.map((status) => (
            <option key={status} value={status}>
              {t(`goodsReceipts.statuses.${status}`)}
            </option>
          ))}
        </SelectField>
      </div>
      <QueryState query={receipts}>
        {({ receipts: list, total }) =>
          list.length === 0 ? (
            <p className="muted">{t('goodsReceipts.none')}</p>
          ) : (
            <>
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('goodsReceipts.number')}</th>
                    <th scope="col">{t('goodsReceipts.supplier')}</th>
                    <th scope="col">{t('goodsReceipts.invoiceNo')}</th>
                    <th scope="col">{t('goodsReceipts.order')}</th>
                    <th scope="col">{t('goodsReceipts.postedDate')}</th>
                    <th scope="col">{t('purchaseOrders.lines')}</th>
                    <th scope="col">{t('goodsReceipts.total')}</th>
                    <th scope="col">{t('goodsReceipts.status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((receipt) => (
                    <tr key={receipt.id}>
                      <td>
                        <Link to={`/goods-receipts/${receipt.id}`}>{receipt.number}</Link>
                      </td>
                      <td>{receipt.supplier.name}</td>
                      <td>{receipt.supplierInvoiceNo ?? t('common.none')}</td>
                      <td>{receipt.purchaseOrder?.number ?? t('common.none')}</td>
                      <td>{receipt.postedDate ? <DateText value={receipt.postedDate} /> : t('common.none')}</td>
                      <td>{receipt.lines}</td>
                      <td>{birr(receipt.total, i18n.language)}</td>
                      <td>{t(`goodsReceipts.statuses.${receipt.status}`)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {total > list.length && (
                <p className="muted">{t('purchaseOrders.showing', { shown: list.length, total })}</p>
              )}
            </>
          )
        }
      </QueryState>
    </section>
  );
}
