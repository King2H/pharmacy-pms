import { DASHBOARD_TILE_PAGES, type Dashboard as DashboardData, type DashboardTile } from '@pms/shared';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { useBirr } from '../shifts/index.js';
import { useDashboard } from './queries.js';
import { textLink } from '../../components/ui/styles.js';

type Data<K extends DashboardTile> = NonNullable<DashboardData[K]>;

/** A tile's title is the link to the page its figures come from. */
function Tile({ tile, title, children }: { tile: DashboardTile; title: string; children: ReactNode }) {
  return (
    <li className="rounded-lg border border-border bg-surface px-4 py-3 shadow-card" aria-labelledby={`tile-${tile}`}>
      <h2 id={`tile-${tile}`} className="mt-0 mb-2 text-body font-semibold">
        <Link to={DASHBOARD_TILE_PAGES[tile].path} className={textLink}>
          {title}
        </Link>
      </h2>
      {children}
    </li>
  );
}

/** A tile's main figure; a warning one (overdue, expired) is drawn in the danger colour. */
function Figure({ value, label, warning = false }: { value: ReactNode; label: ReactNode; warning?: boolean }) {
  return (
    <p className="my-1 text-body text-text">
      <strong className={warning ? 'text-title font-semibold text-danger' : 'text-title font-semibold text-text'}>
        {value}
      </strong>{' '}
      <span className="text-text-muted">{label}</span>
    </p>
  );
}

const tileText = 'my-1 text-body text-text';
const tileNote = 'my-1 text-body text-text-muted';
const tileList = 'mt-2 mb-0 list-none p-0 text-small';

function SalesTile({ data }: { data: Data<'sales'> }) {
  const { t } = useTranslation();
  const birr = useBirr();
  const { today, lastWeek } = data;
  return (
    <Tile tile="sales" title={t(data.ownSalesOnly ? 'dashboard.sales.own' : 'dashboard.sales.title')}>
      <Figure value={birr(today.netSales)} label={t('dashboard.sales.net')} />
      <p className={tileText}>
        {t('dashboard.sales.count', { count: today.saleCount })}
        {today.average !== null && ` · ${t('dashboard.sales.average', { amount: birr(today.average) })}`}
      </p>
      <p className={tileNote}>
        {t('dashboard.sales.lastWeek')} (<DateText value={lastWeek.date} />
        ): {birr(lastWeek.netSales)} · {t('dashboard.sales.count', { count: lastWeek.saleCount })}
        {lastWeek.average !== null && ` · ${t('dashboard.sales.average', { amount: birr(lastWeek.average) })}`}
      </p>
    </Tile>
  );
}

function TakingsTile({ data }: { data: Data<'takings'> }) {
  const { t, i18n } = useTranslation();
  const birr = useBirr();
  const name = (method: { nameEn: string; nameAm: string | null }) =>
    i18n.language === 'am' && method.nameAm ? method.nameAm : method.nameEn;
  return (
    <Tile tile="takings" title={t('dashboard.takings.title')}>
      <Figure value={birr(data.total)} label={t('dashboard.takings.total')} />
      {data.methods.length === 0 ? (
        <p className={tileNote}>{t('dashboard.takings.none')}</p>
      ) : (
        <dl className={tileList}>
          {data.methods.map((row) => (
            <div key={row.method.id} className="flex justify-between gap-2">
              <dt>{name(row.method)}</dt>
              <dd className="m-0 text-right tabular-nums whitespace-nowrap">{birr(row.net)}</dd>
            </div>
          ))}
        </dl>
      )}
    </Tile>
  );
}

function OpenShiftsTile({ data }: { data: Data<'openShifts'> }) {
  const { t } = useTranslation();
  return (
    <Tile tile="openShifts" title={t('dashboard.openShifts.title')}>
      <Figure value={data.count} label={t('dashboard.openShifts.open', { count: data.count })} />
      {data.shifts.length > 0 && (
        <ul className={tileList}>
          {data.shifts.map((shift) => (
            <li key={shift.id}>
              <Link to={`/shifts/${shift.id}`} className={textLink}>
                {shift.number}
              </Link>{' '}
              · {shift.user.name} · {shift.drawer.name} ·{' '}
              <span className="text-text-muted">
                <DateText value={shift.openedAt} dateTime />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Tile>
  );
}

function DispensingOrdersTile({ data }: { data: Data<'dispensingOrders'> }) {
  const { t } = useTranslation();
  return (
    <Tile tile="dispensingOrders" title={t('dashboard.dispensingOrders.title')}>
      <Figure value={data.toVerify} label={t('dashboard.dispensingOrders.toVerify')} />
      <Figure value={data.toPay} label={t('dashboard.dispensingOrders.toPay')} />
    </Tile>
  );
}

function LowStockTile({ data }: { data: Data<'lowStock'> }) {
  const { t } = useTranslation();
  return (
    <Tile tile="lowStock" title={t('dashboard.lowStock.title')}>
      <Figure value={data.products} label={t('dashboard.lowStock.products', { count: data.products })} />
    </Tile>
  );
}

function ExpiryTile({ data }: { data: Data<'expiry'> }) {
  const { t } = useTranslation();
  const birr = useBirr();
  const value = (amount: string | null) => (amount === null ? '' : ` · ${birr(amount)}`);
  return (
    <Tile tile="expiry" title={t('dashboard.expiry.title')}>
      <Figure
        value={data.near.lots}
        label={
          <>
            {t('dashboard.expiry.near', { count: data.near.lots, days: data.days })}
            {value(data.near.value)}
          </>
        }
      />
      <Figure
        value={data.expired.lots}
        warning={data.expired.lots > 0}
        label={
          <>
            {t('dashboard.expiry.expired', { count: data.expired.lots })}
            {value(data.expired.value)}
          </>
        }
      />
    </Tile>
  );
}

function CountTile({ tile, count }: { tile: 'countsToReview' | 'pricesToReview'; count: number }) {
  const { t } = useTranslation();
  return (
    <Tile tile={tile} title={t(`dashboard.${tile}.title`)}>
      <Figure value={count} label={t(`dashboard.${tile}.waiting`, { count })} />
    </Tile>
  );
}

function PayablesDueTile({ data }: { data: Data<'payablesDue'> }) {
  const { t } = useTranslation();
  const birr = useBirr();
  return (
    <Tile tile="payablesDue" title={t('dashboard.payablesDue.title')}>
      <Figure
        value={birr(data.overdue.amount)}
        warning={data.overdue.count > 0}
        label={t('dashboard.payablesDue.overdue', { count: data.overdue.count })}
      />
      <Figure
        value={birr(data.dueThisWeek.amount)}
        label={
          <>
            {t('dashboard.payablesDue.dueThisWeek', { count: data.dueThisWeek.count })}{' '}
            <DateText value={data.through} />
          </>
        }
      />
    </Tile>
  );
}

function TileFor({ tile, data }: { tile: DashboardTile; data: DashboardData }) {
  switch (tile) {
    case 'sales':
      return data.sales ? <SalesTile data={data.sales} /> : null;
    case 'takings':
      return data.takings ? <TakingsTile data={data.takings} /> : null;
    case 'openShifts':
      return data.openShifts ? <OpenShiftsTile data={data.openShifts} /> : null;
    case 'dispensingOrders':
      return data.dispensingOrders ? <DispensingOrdersTile data={data.dispensingOrders} /> : null;
    case 'lowStock':
      return data.lowStock ? <LowStockTile data={data.lowStock} /> : null;
    case 'expiry':
      return data.expiry ? <ExpiryTile data={data.expiry} /> : null;
    case 'countsToReview':
      return data.countsToReview ? <CountTile tile="countsToReview" count={data.countsToReview.count} /> : null;
    case 'pricesToReview':
      return data.pricesToReview ? <CountTile tile="pricesToReview" count={data.pricesToReview.count} /> : null;
    case 'payablesDue':
      return data.payablesDue ? <PayablesDueTile data={data.payablesDue} /> : null;
  }
}

/**
 * What needs attention today at the signed-in branch (#139): one tile per page the reader may open, each figure
 * read from the same use case as the page it links to. Read again every minute while the page is open.
 */
export function Dashboard() {
  const { t } = useTranslation();
  const dashboard = useDashboard();
  return (
    <QueryState query={dashboard}>
      {(data) =>
        data.tiles.length === 0 ? null : (
          <section aria-label={t('dashboard.title')}>
            <ul className="mt-0 mb-6 grid list-none grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-4 p-0">
              {data.tiles.map((tile) => (
                <TileFor key={tile} tile={tile} data={data} />
              ))}
            </ul>
          </section>
        )
      }
    </QueryState>
  );
}
