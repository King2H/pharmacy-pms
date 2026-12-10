import { PURCHASE_ORDER_STATUSES, type PurchaseOrderQuery } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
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
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('purchaseOrders.title')}</h1>
        {permissions.includes('purchasing.manage') && (
          <Link className="button primary" to="/purchase-orders/new">
            {t('purchaseOrders.add')}
          </Link>
        )}
      </div>
      <div className="filters" role="search" aria-label={t('purchaseOrders.filters')}>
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
      </div>
      <QueryState query={orders}>
        {({ orders: list, total }) =>
          list.length === 0 ? (
            <p className="muted">{t('purchaseOrders.none')}</p>
          ) : (
            <>
              <table>
                <thead>
                  <tr>
                    <th scope="col">{t('purchaseOrders.number')}</th>
                    <th scope="col">{t('purchaseOrders.supplier')}</th>
                    <th scope="col">{t('purchaseOrders.orderDate')}</th>
                    <th scope="col">{t('purchaseOrders.expectedDate')}</th>
                    <th scope="col">{t('purchaseOrders.lines')}</th>
                    <th scope="col">{t('purchaseOrders.estTotal')}</th>
                    <th scope="col">{t('purchaseOrders.status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((order) => (
                    <tr key={order.id}>
                      <td>
                        <Link to={`/purchase-orders/${order.id}`}>{order.number}</Link>
                      </td>
                      <td>{order.supplier.name}</td>
                      <td>
                        <DateText value={order.orderDate} />
                      </td>
                      <td>{order.expectedDate ? <DateText value={order.expectedDate} /> : t('common.none')}</td>
                      <td>{order.lines}</td>
                      <td>{birr(order.estTotal, i18n.language)}</td>
                      <td>{t(`purchaseOrders.statuses.${order.status}`)}</td>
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
