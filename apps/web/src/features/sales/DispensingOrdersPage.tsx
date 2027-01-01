import { DISPENSING_ORDER_STATUSES, type DispensingOrderStatus } from '@pms/shared';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { useSignedIn } from '../auth/index.js';
import { useDispensingOrders } from './queries.js';
import {
  Badge,
  Button,
  ButtonLink,
  FilterBar,
  Input,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Th,
} from '../../components/ui/index.js';
import { fieldHint, fieldLabel, fieldStack, textLink } from '../../components/ui/styles.js';

const PAGE_SIZE = 50;
/** Results follow the typing after this pause. */
const TYPING_PAUSE_MS = 250;

/** An order's status, as a badge. */
export function OrderStatusBadge({ status }: { status: DispensingOrderStatus }) {
  const { t } = useTranslation();
  const tone = status === 'open' || status === 'verified' ? 'danger' : 'neutral';
  return <Badge tone={tone}>{t(`orders.statuses.${status}`)}</Badge>;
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          title={<span id="page-title">{t('orders.title')}</span>}
          actions={
            canPrepare && (
              <ButtonLink variant="primary" to="/dispensing-orders/new">
                {t('orders.prepare')}
              </ButtonLink>
            )
          }
        />
        <FilterBar align="labels" role="search" label={t('orders.filters')}>
          <div className={fieldStack}>
            <label htmlFor="orders-search" className={fieldLabel}>
              {t('patients.search')}
            </label>
            <Input
              id="orders-search"
              type="search"
              autoFocus
              autoComplete="off"
              value={searchText}
              aria-describedby="orders-search-hint"
              onChange={(event) => setSearchText(event.target.value)}
            />
            <p id="orders-search-hint" className={`${fieldHint} m-0`}>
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
        </FilterBar>
        <QueryState query={orders}>
          {({ orders: rows, total }) => {
            const first = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
            const last = Math.min(page * PAGE_SIZE, total);
            return (
              <>
                <p role="status" className="mt-0 mb-4 text-body text-text-muted">
                  {t('patients.showing', { first, last, total })}
                </p>
                {total > 0 && (
                  <Table label={t('orders.title')}>
                    <thead>
                      <tr>
                        <Th>{t('orders.number')}</Th>
                        <Th>{t('orders.preparedAt')}</Th>
                        <Th>{t('orders.prescription')}</Th>
                        <Th>{t('orders.patient')}</Th>
                        <Th>{t('orders.lines')}</Th>
                        <Th>{t('orders.preparedBy')}</Th>
                        <Th>{t('orders.status')}</Th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((order) => (
                        <tr key={order.id}>
                          <Td>
                            <Link to={`/dispensing-orders/${order.id}`} className={textLink}>
                              {order.number}
                            </Link>
                            {order.note && <span className="text-text-muted"> {order.note}</span>}
                          </Td>
                          <Td>
                            <DateText value={order.preparedAt} dateTime />
                          </Td>
                          <Td>
                            {order.prescription?.number ?? '—'}
                            {order.controlled && (
                              <>
                                {' '}
                                <Badge tone="danger">{t('counter.classes.controlled')}</Badge>
                              </>
                            )}
                          </Td>
                          <Td>
                            {order.patient ? (
                              <>
                                {order.patient.fullName} <span className="text-text-muted">{order.patient.code}</span>
                              </>
                            ) : (
                              '—'
                            )}
                          </Td>
                          <Td>{order.lineCount}</Td>
                          <Td>{order.preparedBy.name}</Td>
                          <Td>
                            <OrderStatusBadge status={order.status} />
                          </Td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                )}
                <nav className="flex flex-wrap items-center gap-2" aria-label={t('products.pages')}>
                  <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>
                    {t('products.previous')}
                  </Button>
                  <Button disabled={last >= total} onClick={() => setPage(page + 1)}>
                    {t('products.next')}
                  </Button>
                </nav>
              </>
            );
          }}
        </QueryState>
      </section>
    </PageContainer>
  );
}
