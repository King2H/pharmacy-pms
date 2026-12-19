import { z } from 'zod';
import type { PermissionCode } from '../permissions.js';
import { PAYMENT_METHOD_KINDS } from './paymentMethods.js';

/**
 * The dashboard (#139, FR-RPT-9): what needs attention today in the signed-in branch, one tile per report, each figure
 * taken from the report its tile opens. Read on each request; nothing is stored.
 */

export const DASHBOARD_TILES = [
  'sales',
  'takings',
  'openShifts',
  'dispensingOrders',
  'lowStock',
  'expiry',
  'countsToReview',
  'pricesToReview',
  'payablesDue',
] as const;
export type DashboardTile = (typeof DASHBOARD_TILES)[number];

/**
 * The page each tile opens, and who may open it: a tile shows only to them. These are the pages' own rules in the
 * web app's navigation (a web test checks they agree).
 */
export const DASHBOARD_TILE_PAGES: Record<DashboardTile, { path: string; permission: readonly PermissionCode[] }> = {
  sales: { path: '/reports/sales', permission: ['reports.all', 'finance.manage', 'pos.sell'] },
  takings: { path: '/day-close', permission: ['day.close', 'finance.manage', 'reports.all'] },
  openShifts: { path: '/shifts', permission: ['shift.own', 'day.close', 'reports.all', 'reports.own_shift'] },
  dispensingOrders: { path: '/dispensing-orders', permission: ['pos.sell', 'rx.dispense', 'rx.controlled'] },
  lowStock: { path: '/purchase-orders/new', permission: ['purchasing.manage'] },
  expiry: { path: '/expiry', permission: ['reports.stock', 'reports.all', 'inventory.adjust', 'batches.block'] },
  countsToReview: {
    path: '/stock-counts',
    permission: ['inventory.adjust', 'inventory.adjust_approve', 'reports.stock', 'rx.controlled'],
  },
  pricesToReview: { path: '/price-review', permission: ['prices.change'] },
  payablesDue: { path: '/payables', permission: ['finance.manage', 'reports.all'] },
};

/** The tiles a user with these permissions sees: those whose page they may open. */
export function dashboardTilesFor(permissions: readonly PermissionCode[]): DashboardTile[] {
  return DASHBOARD_TILES.filter((tile) =>
    DASHBOARD_TILE_PAGES[tile].permission.some((permission) => permissions.includes(permission)),
  );
}

const amount = z.string().meta({ description: 'Birr, two decimals.' });
const counted = z.object({ count: z.number().int(), amount });

const DaySalesSchema = z.object({
  date: z.iso.date(),
  netSales: amount.meta({ description: "The sales report's net sales for the day." }),
  saleCount: z.number().int(),
  average: amount.nullable().meta({ description: 'Net sales per sale; null without sales.' }),
});

export const DashboardSchema = z
  .object({
    today: z.iso.date().meta({ description: "The branch's business date." }),
    tiles: z.array(z.enum(DASHBOARD_TILES)).meta({ description: 'The tiles the reader sees, in order.' }),
    sales: z
      .object({
        today: DaySalesSchema,
        lastWeek: DaySalesSchema.meta({ description: 'The same weekday a week before.' }),
        ownSalesOnly: z.boolean().meta({ description: 'A seller sees their own sales, as in the sales report.' }),
      })
      .optional(),
    takings: z
      .object({
        methods: z.array(
          z.object({
            method: z.object({
              id: z.uuid(),
              code: z.string(),
              nameEn: z.string(),
              nameAm: z.string().nullable(),
              kind: z.enum(PAYMENT_METHOD_KINDS),
            }),
            net: amount.meta({ description: "The day close's net by the method: taken − refunded + received." }),
          }),
        ),
        total: amount,
      })
      .optional(),
    openShifts: z
      .object({
        count: z.number().int(),
        shifts: z
          .array(
            z.object({
              id: z.uuid(),
              number: z.string(),
              user: z.object({ id: z.uuid(), name: z.string() }),
              drawer: z.object({ id: z.uuid(), name: z.string() }),
              openedAt: z.iso.datetime({ offset: true }),
            }),
          )
          .meta({ description: 'The first ten, the oldest first.' }),
      })
      .optional(),
    dispensingOrders: z
      .object({
        toVerify: z.number().int().meta({ description: 'Open orders with a prescription, waiting for a pharmacist.' }),
        toPay: z.number().int().meta({ description: 'Orders the cash desk may take payment for.' }),
      })
      .optional(),
    lowStock: z
      .object({ products: z.number().int().meta({ description: 'Products at or below their reorder level.' }) })
      .optional(),
    expiry: z
      .object({
        days: z.number().int().meta({ description: 'The longest near-expiry threshold.' }),
        near: z.object({ lots: z.number().int(), value: amount.nullable() }),
        expired: z.object({ lots: z.number().int(), value: amount.nullable() }),
      })
      .meta({ description: 'Values only for costs.view.' })
      .optional(),
    countsToReview: z.object({ count: z.number().int() }).optional(),
    pricesToReview: z.object({ count: z.number().int() }).optional(),
    payablesDue: z
      .object({
        through: z.iso.date().meta({ description: 'The last day of the coming week.' }),
        overdue: counted.meta({ description: 'Unpaid invoices past their due date, at what is left open.' }),
        dueThisWeek: counted.meta({ description: 'Unpaid invoices due from today to `through`.' }),
      })
      .optional(),
  })
  .meta({ id: 'Dashboard' });
export type Dashboard = z.infer<typeof DashboardSchema>;
