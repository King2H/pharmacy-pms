/**
 * Document numbers (Phase 1 §7.5): gapless per branch, per document type, per year, e.g. `B01-SAL-2026-000123`.
 * The API takes the sequence number from a locked counter row in the transaction that posts the document;
 * this module only names the types and writes and reads the numbers.
 */

/**
 * Every numbered document type. A code is part of every number already printed, so it is never changed or
 * reused for another document.
 */
export const DOCUMENT_TYPES = {
  SAL: 'Sale',
  SRT: 'Sale return',
  PO: 'Purchase order',
  GRN: 'Goods receipt',
  SUR: 'Return to supplier',
  TRF: 'Stock transfer',
  ADJ: 'Stock adjustment',
  CNT: 'Stock count',
  DSP: 'Disposal',
  DO: 'Dispensing order',
  OPN: 'Opening stock',
  RCL: 'Batch recall',
  EXQ: 'Expiry quarantine',
  SPY: 'Supplier payment',
  SCN: 'Supplier credit note',
  SHF: 'Cash shift',
  VOD: 'Sale void',
  RX: 'Prescription',
  EXP: 'Expense',
  CPY: 'Customer payment',
  BCR: 'Batch correction',
} as const satisfies Record<string, string>;

export type DocumentType = keyof typeof DOCUMENT_TYPES;

/** Digits of the sequence part; numbers past 999999 in one year simply get longer. */
export const SEQUENCE_DIGITS = 6;

/** A branch code: 2 to 6 capital letters or digits ("B01"). */
export const BRANCH_CODE_PATTERN = /^[A-Z0-9]{2,6}$/;

const NUMBER_PATTERN = /^([A-Z0-9]{2,6})-([A-Z]{2,4})-(\d{4})-(\d{6,})$/;

export class DocumentNumberError extends Error {
  override name = 'DocumentNumberError';
}

export interface DocumentNumberParts {
  branchCode: string;
  docType: DocumentType;
  year: number;
  sequence: number;
}

export function isDocumentType(value: string): value is DocumentType {
  return Object.hasOwn(DOCUMENT_TYPES, value);
}

/** `B01-SAL-2026-000123`. */
export function formatDocumentNumber({ branchCode, docType, year, sequence }: DocumentNumberParts): string {
  if (!BRANCH_CODE_PATTERN.test(branchCode)) throw new DocumentNumberError(`Not a branch code: "${branchCode}"`);
  if (!isDocumentType(docType)) throw new DocumentNumberError(`Not a document type: "${String(docType)}"`);
  if (!Number.isInteger(year) || year < 2000 || year > 9999) throw new DocumentNumberError(`Not a year: ${year}`);
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new DocumentNumberError(`A sequence number is a whole number from 1: ${sequence}`);
  }
  return `${branchCode}-${docType}-${year}-${String(sequence).padStart(SEQUENCE_DIGITS, '0')}`;
}

/** Reads a number typed or scanned at the counter (a receipt to return against); null if it is not one. */
export function parseDocumentNumber(text: string): DocumentNumberParts | null {
  const match = NUMBER_PATTERN.exec(text.trim().toUpperCase());
  if (!match) return null;
  const docType = match[2] as string;
  if (!isDocumentType(docType)) return null;
  const parts = { branchCode: match[1] as string, docType, year: Number(match[3]), sequence: Number(match[4]) };
  if (parts.year < 2000 || parts.sequence < 1 || !Number.isSafeInteger(parts.sequence)) return null;
  return parts;
}
