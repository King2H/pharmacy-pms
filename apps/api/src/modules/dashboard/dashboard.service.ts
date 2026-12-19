import {
  addDays,
  businessDate,
  dashboardTilesFor,
  Money,
  type Dashboard,
  type DashboardTile,
  type PermissionCode,
} from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import { expiryReport, findLowStock, listStockCounts } from '../inventory/index.js';
import { findBranch } from '../organization/index.js';
import { getPayablesDue } from '../payables/index.js';
import { listPriceReviews } from '../pricing/index.js';
import { getSalesReport } from '../reports/index.js';
import { getDayReport, listDispensingOrders } from '../sales/index.js';
import { listShifts } from '../shifts/index.js';
import { daySales, lotsOf } from './dashboard.policy.js';

/** Who reads the dashboard: their account, signed-in branch and permissions. */
export interface DashboardReader {
  userId: string;
  ip: string | null;
  branch: { id: string; code: string; nameEn: string; nameAm: string };
  permissions: readonly PermissionCode[];
}

const has = (reader: DashboardReader, permission: PermissionCode) => reader.permissions.includes(permission);

/**
 * Use case: the dashboard (#139, FR-RPT-9): each tile the reader may open, its figure read from the same use case as
 * the report it opens, for the signed-in branch today. Nothing is stored; the page asks again every minute.
 */
export async function getDashboard(db: Queryable, reader: DashboardReader, now = new Date()): Promise<Dashboard> {
  const branch = await findBranch(db, reader.branch.id);
  if (!branch) throw new Error(`The signed-in branch ${reader.branch.id} does not exist`);
  const today = businessDate(now, branch.timeZone);
  const branchId = branch.id;
  const tiles = dashboardTilesFor(reader.permissions);

  const figures: { [T in DashboardTile]: () => Promise<NonNullable<Dashboard[T]>> } = {
    async sales() {
      const day = (date: string) =>
        getSalesReport(db, reader, { from: date, to: date, scope: 'branch', groupBy: 'day' });
      const lastWeek = addDays(today, -7);
      const [now_, before] = await Promise.all([day(today), day(lastWeek)]);
      return {
        today: daySales(today, now_.totals),
        lastWeek: daySales(lastWeek, before.totals),
        ownSalesOnly: now_.ownSalesOnly,
      };
    },
    async takings() {
      const report = await getDayReport(db, branchId, { date: today }, now);
      const methods = report.methods.map((row) => ({ method: row.method, net: row.net }));
      return { methods, total: Money.sum(methods.map((row) => Money.of(row.net))).toFixed(2) };
    },
    async openShifts() {
      const managesShifts = has(reader, 'day.close');
      const viewer = { userId: reader.userId, managesShifts, readsAll: managesShifts || has(reader, 'reports.all') };
      const { shifts, total } = await listShifts(db, viewer, branchId, { status: 'open', page: 1, pageSize: 10 });
      return {
        count: total,
        shifts: shifts.map((shift) => ({
          id: shift.id,
          number: shift.number,
          user: shift.user,
          drawer: shift.drawer,
          openedAt: shift.openedAt,
        })),
      };
    },
    async dispensingOrders() {
      const actor = { userId: reader.userId, branchId, ip: reader.ip, permissions: reader.permissions };
      const count = async (query: { status?: 'open'; payable: boolean }) =>
        (await listDispensingOrders(db, actor, branchId, { ...query, page: 1, pageSize: 1 })).total;
      const [toVerify, toPay] = await Promise.all([
        count({ status: 'open', payable: false }),
        count({ payable: true }),
      ]);
      return { toVerify, toPay };
    },
    async lowStock() {
      return { products: (await findLowStock(db, branchId, today)).length };
    },
    async expiry() {
      const report = await expiryReport(db, { branchId, withCost: has(reader, 'costs.view'), now, query: {} });
      return {
        days: Math.max(...report.thresholds),
        near: lotsOf(report.totals.thresholds),
        expired: lotsOf([report.totals.expired]),
      };
    },
    async countsToReview() {
      return { count: (await listStockCounts(db, branchId, { status: 'submitted', page: 1, pageSize: 1 })).total };
    },
    async pricesToReview() {
      return { count: (await listPriceReviews(db)).items.length };
    },
    async payablesDue() {
      return getPayablesDue(db, branchId, now);
    },
  };

  const dashboard: Dashboard = { today, tiles };
  const read = await Promise.all(tiles.map(async (tile) => [tile, await figures[tile]()] as const));
  for (const [tile, figure] of read) Object.assign(dashboard, { [tile]: figure });
  return dashboard;
}
