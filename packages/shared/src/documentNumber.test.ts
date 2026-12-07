import { describe, expect, it } from 'vitest';
import {
  DOCUMENT_TYPES,
  DocumentNumberError,
  formatDocumentNumber,
  isDocumentType,
  parseDocumentNumber,
} from './documentNumber.js';

describe('formatDocumentNumber', () => {
  it('writes branch, type, year and a six-digit sequence', () => {
    expect(formatDocumentNumber({ branchCode: 'B01', docType: 'SAL', year: 2026, sequence: 123 })).toBe(
      'B01-SAL-2026-000123',
    );
    expect(formatDocumentNumber({ branchCode: 'MAIN', docType: 'DO', year: 2027, sequence: 1 })).toBe(
      'MAIN-DO-2027-000001',
    );
  });

  it('grows past six digits instead of wrapping', () => {
    expect(formatDocumentNumber({ branchCode: 'B01', docType: 'SAL', year: 2026, sequence: 1_234_567 })).toBe(
      'B01-SAL-2026-1234567',
    );
  });

  it('refuses parts that would make an unreadable number', () => {
    const ok = { branchCode: 'B01', docType: 'SAL', year: 2026, sequence: 1 } as const;
    expect(() => formatDocumentNumber({ ...ok, branchCode: 'b01' })).toThrow(DocumentNumberError);
    expect(() => formatDocumentNumber({ ...ok, branchCode: 'B-1' })).toThrow('branch code');
    expect(() => formatDocumentNumber({ ...ok, docType: 'XXX' as 'SAL' })).toThrow('document type');
    expect(() => formatDocumentNumber({ ...ok, year: 1999 })).toThrow('year');
    expect(() => formatDocumentNumber({ ...ok, year: 2026.5 })).toThrow('year');
    expect(() => formatDocumentNumber({ ...ok, year: 10_000 })).toThrow('year');
    expect(() => formatDocumentNumber({ ...ok, sequence: 0 })).toThrow('from 1');
    expect(() => formatDocumentNumber({ ...ok, sequence: 1.5 })).toThrow('from 1');
  });
});

describe('parseDocumentNumber', () => {
  it('reads what formatDocumentNumber writes, ignoring case and spaces around it', () => {
    expect(parseDocumentNumber('B01-SAL-2026-000123')).toEqual({
      branchCode: 'B01',
      docType: 'SAL',
      year: 2026,
      sequence: 123,
    });
    expect(parseDocumentNumber(' b01-grn-2026-1234567 ')).toEqual({
      branchCode: 'B01',
      docType: 'GRN',
      year: 2026,
      sequence: 1_234_567,
    });
  });

  it('round-trips every document type', () => {
    for (const docType of Object.keys(DOCUMENT_TYPES)) {
      if (!isDocumentType(docType)) throw new Error('unreachable');
      const parts = { branchCode: 'B01', docType, year: 2026, sequence: 42 };
      expect(parseDocumentNumber(formatDocumentNumber(parts))).toEqual(parts);
    }
  });

  it('answers null for anything else', () => {
    expect(parseDocumentNumber('')).toBeNull();
    expect(parseDocumentNumber('B01-SAL-2026-123')).toBeNull();
    expect(parseDocumentNumber('B01-XYZ-2026-000123')).toBeNull();
    expect(parseDocumentNumber('B01-SAL-1999-000123')).toBeNull();
    expect(parseDocumentNumber('B01-SAL-2026-000000')).toBeNull();
    expect(parseDocumentNumber('B01-SAL-2026-99999999999999999999')).toBeNull();
  });

  it('knows the document types', () => {
    expect(isDocumentType('SAL')).toBe(true);
    expect(isDocumentType('toString')).toBe(false);
  });
});
