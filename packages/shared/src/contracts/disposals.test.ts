import { describe, expect, it } from 'vitest';
import { CreateDisposalRequestSchema, DisposalQuerySchema } from './disposals.js';
import { CreateSupplierReturnRequestSchema, SupplierReturnQuerySchema } from './supplierReturns.js';

const lotId = '01900000-0000-7000-8000-000000000001';
const locationId = '01900000-0000-7000-8000-000000000002';
const supplierId = '01900000-0000-7000-8000-000000000003';
const line = { lotId, locationId, quantity: 5 };
const witnesses = [
  { name: ' Almaz Tesfaye ', role: 'Pharmacist' },
  { name: 'Dawit Bekele', role: 'Inspector' },
];

const paths = (result: { error?: { issues: { path: PropertyKey[] }[] } }) =>
  result.error?.issues.map((issue) => issue.path.join('.')) ?? [];

describe('disposal contracts', () => {
  it('reads a disposal with the defaults, blank texts left out', () => {
    expect(
      CreateDisposalRequestSchema.parse({ method: 'incineration', witnesses, authorityReference: ' ', lines: [line] }),
    ).toEqual({
      method: 'incineration',
      methodNote: null,
      disposedOn: null,
      witnesses: [
        { name: 'Almaz Tesfaye', role: 'Pharmacist' },
        { name: 'Dawit Bekele', role: 'Inspector' },
      ],
      authorityReference: null,
      note: null,
      lines: [line],
    });
  });

  it('needs two different witnesses, a note for another method, and each lot once', () => {
    const parse = (body: object) =>
      paths(CreateDisposalRequestSchema.safeParse({ method: 'incineration', witnesses, lines: [line], ...body }));
    expect(parse({ witnesses: [witnesses[0]] })).toEqual(['witnesses']);
    expect(parse({ witnesses: [witnesses[1], { name: 'dawit bekele', role: 'Owner' }] })).toEqual(['witnesses.1.name']);
    expect(parse({ method: 'other' })).toEqual(['methodNote']);
    expect(parse({ method: 'other', methodNote: 'Returned to the manufacturer' })).toEqual([]);
    expect(parse({ lines: [line, line] })).toEqual(['lines.1.lotId']);
    expect(parse({ lines: [] })).toEqual(['lines']);
    expect(parse({ lines: [{ ...line, quantity: 0 }] })).toEqual(['lines.0.quantity']);
    expect(DisposalQuerySchema.parse({})).toEqual({ page: 1, pageSize: 50 });
  });
});

describe('supplier return contracts', () => {
  it('reads a return, asking for credit unless told not to', () => {
    expect(
      CreateSupplierReturnRequestSchema.parse({ supplierId, reason: 'recalled', supplierReference: '', lines: [line] }),
    ).toEqual({
      supplierId,
      reason: 'recalled',
      note: null,
      supplierReference: null,
      requestCredit: true,
      lines: [line],
    });
    expect(
      CreateSupplierReturnRequestSchema.parse({ supplierId, reason: 'damaged', requestCredit: false, lines: [line] })
        .requestCredit,
    ).toBe(false);
    expect(paths(CreateSupplierReturnRequestSchema.safeParse({ supplierId, reason: 'gift', lines: [line] }))).toEqual([
      'reason',
    ]);
    expect(SupplierReturnQuerySchema.parse({ page: '2' })).toEqual({ page: 2, pageSize: 50 });
  });
});

describe('disposal list query (#140)', () => {
  it('takes a period of disposal dates that ends on or after its start', () => {
    expect(DisposalQuerySchema.parse({ from: '2026-12-01', to: '2026-12-31' })).toEqual({
      from: '2026-12-01',
      to: '2026-12-31',
      page: 1,
      pageSize: 50,
    });
    expect(DisposalQuerySchema.safeParse({ from: '2026-12-31', to: '2026-12-01' }).success).toBe(false);
  });
});
