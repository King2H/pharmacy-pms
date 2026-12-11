import { z } from 'zod';
import { EXPIRY_PRECISIONS } from '../expiry.js';
import { MAX_IMPORT_ROWS, MAX_REPORTED_ISSUES, readImportTable, type ImportTable } from '../imports.js';
import { LocationKindSchema } from './organization.js';

/**
 * Stock (#51, ADR-0004): what a branch holds, lot by lot, and opening stock, the document that brings existing
 * stock in at go-live (G31). Quantities are whole base units; the client shows them in packs and loose units with
 * the product's units (`formatQuantity`).
 */

export const BATCH_STATUSES = ['ok', 'blocked', 'recalled'] as const;
export type BatchStatus = (typeof BATCH_STATUSES)[number];
export const LOT_SOURCES = ['receipt', 'opening', 'found', 'return'] as const;

export const LocationSummarySchema = z.object({
  id: z.uuid(),
  nameEn: z.string(),
  nameAm: z.string(),
  kind: LocationKindSchema,
});

export const StockLotSchema = z
  .object({
    lotId: z.uuid(),
    batchNo: z.string(),
    expiryDate: z.iso.date(),
    expiryPrecision: z.enum(EXPIRY_PRECISIONS),
    batchStatus: z.enum(BATCH_STATUSES),
    location: LocationSummarySchema,
    quantity: z.number().int().meta({ description: 'Base units on hand.' }),
    unitCost: z.string().nullable().meta({ description: 'Cost of one base unit; null without costs.view.' }),
    source: z.enum(LOT_SOURCES),
    receivedAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'StockLot' });

export const StockOnHandSchema = z
  .object({
    productId: z.uuid(),
    onHand: z.number().int().meta({ description: 'Base units on hand at the branch, every location.' }),
    sellable: z.number().int().meta({
      description: 'Base units that can be sold now: at a sellable location, batch not blocked, not expired.',
    }),
    lots: z.array(StockLotSchema).meta({ description: 'Lots with stock, first to expire first.' }),
  })
  .meta({ id: 'StockOnHand' });

export type StockLot = z.infer<typeof StockLotSchema>;
export type StockOnHand = z.infer<typeof StockOnHandSchema>;

// ── Opening stock ────────────────────────────────────────────────────────────

/** The columns of the opening stock file, in the template's order. A row names its product by code or barcode. */
export const OPENING_STOCK_COLUMNS = [
  'product_code',
  'barcode',
  'unit',
  'quantity',
  'batch_no',
  'expiry',
  'mfg_date',
  'unit_cost',
  'location',
] as const;

export type OpeningStockColumn = (typeof OPENING_STOCK_COLUMNS)[number];

export const OPENING_STOCK_REQUIRED: readonly OpeningStockColumn[] = ['quantity', 'batch_no', 'expiry', 'unit_cost'];

/** A lot expiring within this many days of the business date is flagged for a look. */
export const EXPIRY_WARNING_DAYS = 180;

export const BATCH_NO_PATTERN = /^[A-Z0-9][A-Z0-9/._-]{0,39}$/;

export const OPENING_STOCK_ISSUE_CODES = [
  'required',
  'invalid',
  'product_required',
  'not_found',
  'inactive',
  'expired_sellable',
  'made_after_expiry',
  'expires_soon',
  'has_stock',
  'duplicate_row',
] as const;

export type OpeningStockIssueCode = (typeof OPENING_STOCK_ISSUE_CODES)[number];

const cell = z.string().max(500);

export const OpeningStockRowSchema = z
  .object({
    row: z.number().int().min(1).optional().meta({ description: "The row's number in the file, for the report." }),
    ...(Object.fromEntries(OPENING_STOCK_COLUMNS.map((column) => [column, cell.optional()])) as Record<
      OpeningStockColumn,
      z.ZodOptional<typeof cell>
    >),
  })
  .meta({ id: 'OpeningStockRow' });

export const OpeningStockRequestSchema = z.object({
  fileName: z.string().trim().max(200).optional(),
  notes: z.string().trim().max(2000).optional(),
  rows: z.array(OpeningStockRowSchema).min(1).max(MAX_IMPORT_ROWS),
});

export const OpeningStockIssueSchema = z
  .object({
    row: z.number().int(),
    column: z.enum(OPENING_STOCK_COLUMNS).nullable(),
    severity: z.enum(['error', 'warning']),
    code: z.enum(OPENING_STOCK_ISSUE_CODES),
    value: z.string().nullable().meta({ description: 'The cell, or what the issue names: the other row, the date.' }),
    message: z.string(),
  })
  .meta({ id: 'OpeningStockIssue' });

export const OpeningStockReportSchema = z
  .object({
    rows: z.number().int(),
    rowsWithErrors: z.number().int(),
    rowsWithWarnings: z.number().int(),
    issues: z.array(OpeningStockIssueSchema).meta({ description: `Errors first, at most ${MAX_REPORTED_ISSUES}.` }),
    moreIssues: z.number().int().meta({ description: 'Issues not listed.' }),
  })
  .meta({ id: 'OpeningStockReport' });

export const OpeningStockSchema = z
  .object({
    id: z.uuid(),
    number: z.string().meta({ description: 'B01-OPN-2026-000001' }),
    businessDate: z.iso.date(),
    fileName: z.string().nullable(),
    notes: z.string().nullable(),
    lines: z.number().int(),
    postedAt: z.iso.datetime({ offset: true }),
  })
  .meta({ id: 'OpeningStock' });

export const OpeningStockListResponseSchema = z.array(OpeningStockSchema).meta({ id: 'OpeningStockList' });

export type OpeningStockRow = z.infer<typeof OpeningStockRowSchema>;
export type OpeningStockRequest = z.output<typeof OpeningStockRequestSchema>;
export type OpeningStockIssue = z.infer<typeof OpeningStockIssueSchema>;
export type OpeningStockReport = z.infer<typeof OpeningStockReportSchema>;
export type OpeningStock = z.infer<typeof OpeningStockSchema>;

/** A sheet's cells, header row first, as opening stock rows (see `readImportTable`). */
export const openingStockRowsFromTable = (table: readonly (readonly string[])[]): ImportTable<OpeningStockColumn> =>
  readImportTable(table, OPENING_STOCK_COLUMNS, OPENING_STOCK_REQUIRED);
