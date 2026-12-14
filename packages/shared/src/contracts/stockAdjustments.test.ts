import { describe, expect, it } from 'vitest';
import { CreateRoleRequestSchema, UpdateRoleRequestSchema } from './access.js';
import { CreateStockAdjustmentRequestSchema, StockAdjustmentQuerySchema } from './stockAdjustments.js';

const lot = '01900000-0000-7000-8000-000000000001';
const location = '01900000-0000-7000-8000-000000000002';
const unit = '01900000-0000-7000-8000-000000000003';

const paths = (body: unknown) =>
  CreateStockAdjustmentRequestSchema.safeParse(body).error?.issues.map((issue) => issue.path.join('.')) ?? [];

describe('stock adjustment contracts', () => {
  it('reads a line of an existing lot, with the defaults', () => {
    const parsed = CreateStockAdjustmentRequestSchema.parse({
      reason: 'breakage',
      note: ' Dropped a carton ',
      lines: [{ lotId: lot, locationId: location, productUnitId: unit, quantity: -2 }],
    });
    expect(parsed).toEqual({
      reason: 'breakage',
      note: 'Dropped a carton',
      lines: [
        {
          lotId: lot,
          batchNo: null,
          expiry: null,
          mfgDate: null,
          locationId: location,
          productUnitId: unit,
          quantity: -2,
        },
      ],
    });
  });

  it('reads found stock of a new batch, with the expiry as printed', () => {
    const parsed = CreateStockAdjustmentRequestSchema.parse({
      reason: 'found',
      note: 'Behind the shelf',
      lines: [{ batchNo: ' am77 ', expiry: '03/2028', locationId: location, productUnitId: unit, quantity: 5 }],
    });
    expect(parsed.lines[0]).toMatchObject({ batchNo: 'AM77', expiry: { date: '2028-03-31', precision: 'month' } });
  });

  it('keeps each reason to its direction', () => {
    const line = { lotId: lot, locationId: location, productUnitId: unit };
    expect(paths({ reason: 'loss', note: 'Gone', lines: [{ ...line, quantity: 1 }] })).toEqual(['lines.0.quantity']);
    expect(paths({ reason: 'found', note: 'Here', lines: [{ ...line, quantity: -1 }] })).toEqual(['lines.0.quantity']);
    expect(paths({ reason: 'correction', note: 'Typo', lines: [{ ...line, quantity: -1 }] })).toEqual([]);
    expect(paths({ reason: 'correction', note: 'Typo', lines: [{ ...line, quantity: 0 }] })).toEqual([
      'lines.0.quantity',
    ]);
  });

  it('adds a new batch only as found stock or a correction, and only in', () => {
    const line = { batchNo: 'B1', expiry: '2028-01-31', locationId: location, productUnitId: unit };
    expect(paths({ reason: 'damage', note: 'Wet', lines: [{ ...line, quantity: -1 }] })).toEqual([
      'lines.0.quantity',
      'lines.0.batchNo',
    ]);
    expect(paths({ reason: 'correction', note: 'Typo', lines: [{ ...line, quantity: -1 }] })).toEqual([
      'lines.0.quantity',
    ]);
    expect(paths({ reason: 'correction', note: 'Typo', lines: [{ ...line, quantity: 1 }] })).toEqual([]);
  });

  it('asks for a lot or a whole new batch, not both', () => {
    const base = { locationId: location, productUnitId: unit, quantity: 1 };
    expect(paths({ reason: 'found', note: 'Here', lines: [base] })).toEqual(['lines.0.batchNo', 'lines.0.expiry']);
    expect(paths({ reason: 'found', note: 'Here', lines: [{ ...base, lotId: lot, batchNo: 'B1' }] })).toEqual([
      'lines.0.batchNo',
    ]);
    expect(paths({ reason: 'found', note: 'Here', lines: [{ ...base, batchNo: 'B1', expiry: 'soon' }] })).toEqual([
      'lines.0.expiry',
    ]);
  });

  it('refuses the same lot and location twice', () => {
    const line = { lotId: lot, locationId: location, productUnitId: unit, quantity: -1 };
    expect(paths({ reason: 'loss', note: 'Gone', lines: [line, line] })).toEqual(['lines.1.lotId']);
    const found = { batchNo: 'B1', expiry: '2028-01-31', locationId: location, productUnitId: unit, quantity: 1 };
    expect(paths({ reason: 'found', note: 'Here', lines: [found, found] })).toEqual(['lines.1.batchNo']);
  });

  it('needs a note and a line', () => {
    expect(paths({ reason: 'loss', note: ' ', lines: [] })).toEqual(['note', 'lines']);
  });

  it('lists every reason by default', () => {
    expect(StockAdjustmentQuerySchema.parse({})).toEqual({ reason: 'all', page: 1, pageSize: 50 });
  });

  it("reads a role's adjustment limit: 0 by default, null for none", () => {
    const role = { code: 'clerk', nameEn: 'Clerk', nameAm: 'ጸሐፊ', permissions: [] };
    expect(CreateRoleRequestSchema.parse(role).adjustmentLimit).toBe('0');
    expect(CreateRoleRequestSchema.parse({ ...role, adjustmentLimit: null }).adjustmentLimit).toBeNull();
    expect(UpdateRoleRequestSchema.parse({ adjustmentLimit: ' 1500.50 ' })).toEqual({ adjustmentLimit: '1500.50' });
    expect(UpdateRoleRequestSchema.safeParse({ adjustmentLimit: '-1' }).success).toBe(false);
    expect(UpdateRoleRequestSchema.safeParse({ adjustmentLimit: '1.234' }).success).toBe(false);
    expect(CreateRoleRequestSchema.parse(role).discountLimitPercent).toBe('0');
    expect(UpdateRoleRequestSchema.parse({ discountLimitPercent: ' 12.5 ' })).toEqual({ discountLimitPercent: '12.5' });
    expect(UpdateRoleRequestSchema.parse({ discountLimitPercent: null })).toEqual({ discountLimitPercent: null });
    for (const discountLimitPercent of ['100.01', '-1', '1.234', 'ten']) {
      expect(UpdateRoleRequestSchema.safeParse({ discountLimitPercent }).success).toBe(false);
    }
  });
});
