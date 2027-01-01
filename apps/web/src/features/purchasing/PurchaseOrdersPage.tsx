import { PURCHASE_ORDER_STATUSES, type PurchaseOrderQuery } from '@pms/shared';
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
import { usePurchaseOrders } from './queries.js';

const PAGE_SIZE = 50;
const FILTERS = ['open', ...PURCHASE_ORDER_STATUSES, 'all'] as const;

/** The branch's purchase orders (#52), open ones first; purchasing starts new ones here. */
export function PurchaseOrdersPage() {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const [query, setQuery] = useState<Partial<PurchaseOrderQuery>>({ status: 'open', page: 1, pageSize: PAGE_SIZE });
  const orders = usePurchaseOrders(query);
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('purchaseOrders.title')}</span>}
          actions={
            permissions.includes('purchasing.manage') && (
              <ButtonLink variant="primary" to="/purchase-orders/new">
                {t('purchaseOrders.add')}
              </ButtonLink>
            )
          }
        />
        <FilterBar role="search" label={t('purchaseOrders.filters')}>
          <SelectField
            label={t('purchaseOrders.status')}
            value={query.status}
            onChange={(event) =>
              setQuery((current) => ({
                ...current,
                status: event.target.value as PurchaseOrderQuery['status'],
                page: 1,
              }))
            }
          >
            {FILTERS.map((status) => (
              <option key={status} value={status}>
                {t(`purchaseOrders.statuses.${status}`)}
              </option>
            ))}
          </SelectField>
        </FilterBar>
        <QueryState query={orders}>
          {({ orders: list, total }) =>
            list.length === 0 ? (
              <EmptyState message={t('purchaseOrders.none')} />
            ) : (
              <>
                <Table label={t('purchaseOrders.title')}>
                  <thead>
                    <tr>
                      <Th>{t('purchaseOrders.number')}</Th>
                      <Th>{t('purchaseOrders.supplier')}</Th>
                      <Th>{t('purchaseOrders.orderDate')}</Th>
                      <Th>{t('purchaseOrders.expectedDate')}</Th>
                      <Th numeric>{t('purchaseOrders.lines')}</Th>
                      <Th numeric>{t('purchaseOrders.estTotal')}</Th>
                      <Th>{t('purchaseOrders.status')}</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((order) => (
                      <tr key={order.id}>
                        <Td>
                          <Link to={`/purchase-orders/${order.id}`} className={textLink}>
                            {order.number}
                          </Link>
                        </Td>
                        <Td>{order.supplier.name}</Td>
                        <Td>
                          <DateText value={order.orderDate} />
                        </Td>
                        <Td>{order.expectedDate ? <DateText value={order.expectedDate} /> : t('common.none')}</Td>
                        <Td numeric>{order.lines}</Td>
                        <Td numeric>{birr(order.estTotal, i18n.language)}</Td>
                        <Td>{t(`purchaseOrders.statuses.${order.status}`)}</Td>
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
