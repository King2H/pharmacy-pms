import { DISPENSING_ORDER_STATUSES, type DispensingOrderStatus } from '@pms/shared';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { useSignedIn } from '../auth/index.js';
import { useDispensingOrders } from './queries.js';

const PAGE_SIZE = 50;
/** Results follow the typing after this pause. */
const TYPING_PAUSE_MS = 250;

/** An order's status, as a badge. */
export function OrderStatusBadge({ status }: { status: DispensingOrderStatus }) {
  const { t } = useTranslation();
  const tone = status === 'open' || status === 'verified' ? ' urgent' : '';
  return <span className={`badge${tone}`}>{t(`orders.statuses.${status}`)}</span>;
}

/**
 * `/dispensing-orders`: the branch's dispensing orders (#113), newest first: the pharmacist's queue of orders to verify
 * (open, where a pharmacist starts) and the cash desk's of orders to pay (verified), found by number, prescription, note, who
 * prepared it or, for whoever may read patient records, the patient.
 */
export function DispensingOrdersPage() {
  const { t } = useTranslation();
  const { permissions } = useSignedIn();
  const canPrepare = permissions.includes('pos.sell');
  const verifies = permissions.includes('rx.dispense') || permissions.includes('rx.controlled');
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  // A pharmacist starts at the orders waiting for them.
  const [status, setStatus] = useState<DispensingOrderStatus | ''>(verifies ? 'open' : '');
  const [page, setPage] = useState(1);
  useEffect(() => {
    const timer = setTimeout(() => {
      if (searchText.trim() === search) return;
      setSearch(searchText.trim());
      setPage(1);
    }, TYPING_PAUSE_MS);
    return () => clearTimeout(timer);
  });
  const orders = useDispensingOrders({
    search: search || undefined,
    status: status || undefined,
    page,
    pageSize: PAGE_SIZE,
  });

  return (
    <section aria-labelledby="page-title">
      <div className="page-head">
        <h1 id="page-title">{t('orders.title')}</h1>
        {canPrepare && (
          <Link className="button primary" to="/dispensing-orders/new">
            {t('orders.prepare')}
          </Link>
        )}
      </div>
      <div className="filters" role="search" aria-label={t('orders.filters')}>
        <div className="field">
          <label htmlFor="orders-search">{t('patients.search')}</label>
          <input
            id="orders-search"
            type="search"
            autoFocus
            autoComplete="off"
            value={searchText}
            aria-describedby="orders-search-hint"
            onChange={(event) => setSearchText(event.target.value)}
          />
          <p id="orders-search-hint" className="field-hint">
            {t('orders.searchHint')}
          </p>
        </div>
        <SelectField
          label={t('orders.status')}
          value={status}
          onChange={(event) => {
            setStatus(event.target.value as DispensingOrderStatus | '');
            setPage(1);
          }}
        >
          <option value="">{t('orders.statuses.all')}</option>
          {DISPENSING_ORDER_STATUSES.map((value) => (
            <option key={value} value={value}>
              {t(`orders.statuses.${value}`)}
            </option>
          ))}
        </SelectField>
      </div>
      <QueryState query={orders}>
        {({ orders: rows, total }) => {
          const first = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
          const last = Math.min(page * PAGE_SIZE, total);
          return (
            <>
              <p role="status">{t('patients.showing', { first, last, total })}</p>
              {total > 0 && (
                <table>
                  <thead>
                    <tr>
                      <th scope="col">{t('orders.number')}</th>
                      <th scope="col">{t('orders.preparedAt')}</th>
                      <th scope="col">{t('orders.prescription')}</th>
                      <th scope="col">{t('orders.patient')}</th>
                      <th scope="col">{t('orders.lines')}</th>
                      <th scope="col">{t('orders.preparedBy')}</th>
                      <th scope="col">{t('orders.status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((order) => (
                      <tr key={order.id}>
                        <td>
                          <Link to={`/dispensing-orders/${order.id}`}>{order.number}</Link>
                          {order.note && <span className="muted"> {order.note}</span>}
                        </td>
                        <td>
                          <DateText value={order.preparedAt} dateTime />
                        </td>
                        <td>
                          {order.prescription?.number ?? '—'}
                          {order.controlled && <span className="badge urgent"> {t('counter.classes.controlled')}</span>}
                        </td>
                        <td>
                          {order.patient ? (
                            <>
                              {order.patient.fullName} <span className="muted">{order.patient.code}</span>
                            </>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td>{order.lineCount}</td>
                        <td>{order.preparedBy.name}</td>
                        <td>
                          <OrderStatusBadge status={order.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <nav className="pager" aria-label={t('products.pages')}>
                <button type="button" disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  {t('products.previous')}
                </button>
                <button type="button" disabled={last >= total} onClick={() => setPage(page + 1)}>
                  {t('products.next')}
                </button>
              </nav>
            </>
          );
        }}
      </QueryState>
    </section>
  );
}
