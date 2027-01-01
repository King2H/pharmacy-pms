import { GOODS_RECEIPT_STATUSES, type GoodsReceiptQuery } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import {
  ButtonLink,
  EmptyState,
  FilterBar,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Th,
} from '../../components/ui/index.js';
import { textLink } from '../../components/ui/styles.js';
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('goodsReceipts.title')}</span>}
          actions={
            permissions.includes('purchasing.manage') && (
              <ButtonLink variant="primary" to="/goods-receipts/new">
                {t('goodsReceipts.add')}
              </ButtonLink>
            )
          }
        />
        <FilterBar role="search" label={t('goodsReceipts.filters')}>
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
        </FilterBar>
        <QueryState query={receipts}>
          {({ receipts: list, total }) =>
            list.length === 0 ? (
              <EmptyState message={t('goodsReceipts.none')} />
            ) : (
              <>
                <Table label={t('goodsReceipts.title')}>
                  <thead>
                    <tr>
                      <Th>{t('goodsReceipts.number')}</Th>
                      <Th>{t('goodsReceipts.supplier')}</Th>
                      <Th>{t('goodsReceipts.invoiceNo')}</Th>
                      <Th>{t('goodsReceipts.order')}</Th>
                      <Th>{t('goodsReceipts.postedDate')}</Th>
                      <Th numeric>{t('purchaseOrders.lines')}</Th>
                      <Th numeric>{t('goodsReceipts.total')}</Th>
                      <Th>{t('goodsReceipts.status')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((receipt) => (
                      <tr key={receipt.id}>
                        <Td>
                          <Link to={`/goods-receipts/${receipt.id}`} className={textLink}>
                            {receipt.number}
                          </Link>
                        </Td>
                        <Td>{receipt.supplier.name}</Td>
                        <Td>{receipt.supplierInvoiceNo ?? t('common.none')}</Td>
                        <Td>{receipt.purchaseOrder?.number ?? t('common.none')}</Td>
                        <Td>{receipt.postedDate ? <DateText value={receipt.postedDate} /> : t('common.none')}</Td>
                        <Td numeric>{receipt.lines}</Td>
                        <Td numeric>{birr(receipt.total, i18n.language)}</Td>
                        <Td>{t(`goodsReceipts.statuses.${receipt.status}`)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
                {total > list.length && (
                  <p className="mt-0 mb-4 text-body text-text-muted">
                    {t('purchaseOrders.showing', { shown: list.length, total })}
                  </p>
                )}
              </>
            )
          }
        </QueryState>
      </section>
    </PageContainer>
  );
}
