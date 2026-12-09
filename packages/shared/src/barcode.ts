/**
 * Barcodes (#39, Phase 1 G30). Scanners type the barcode like a keyboard. Products may carry an EAN-8, UPC-A,
 * EAN-13 or GTIN-14 (digits with a check digit), or a Code 128 text code; products without one get an
 * internal EAN-13 in the GS1 in-store range (prefix 20), which never collides with a manufacturer's.
 */

/** Printable ASCII without spaces, 4 to 48 characters (what Code 128 and the database accept). */
export const BARCODE_PATTERN = /^[\x21-\x7E]{4,48}$/;

const GTIN_LENGTHS = new Set([8, 12, 13, 14]);

export const INTERNAL_BARCODE_PREFIX = '20';

/** The GS1 check digit of the digits before it (mod 10, weights 3 and 1 from the right). */
export function gtinCheckDigit(digits: string): number {
  if (!/^\d+$/.test(digits)) throw new Error(`Not digits: ${digits}`);
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    const digit = Number(digits[digits.length - 1 - i]);
    sum += i % 2 === 0 ? digit * 3 : digit;
  }
  return (10 - (sum % 10)) % 10;
}

/** Whether all-digit text of a GTIN length has a correct check digit. */
export function isValidGtin(code: string): boolean {
  if (!/^\d+$/.test(code) || !GTIN_LENGTHS.has(code.length)) return false;
  return gtinCheckDigit(code.slice(0, -1)) === Number(code.at(-1));
}

/**
 * Why a barcode is refused, or undefined if it is acceptable. A code of 8, 12, 13 or 14 digits is read as a
 * GTIN and must have a correct check digit: a mistyped or misread one is refused rather than stored.
 */
export function barcodeProblem(code: string): string | undefined {
  if (!BARCODE_PATTERN.test(code)) return 'Letters, digits and symbols without spaces, 4 to 48 characters';
  if (/^\d+$/.test(code) && GTIN_LENGTHS.has(code.length) && !isValidGtin(code))
    return 'The check digit is wrong (EAN/UPC); scan it again or check the number';
  return undefined;
}

/** The internal EAN-13 for a sequence number: 20 + ten digits + check digit. */
export function internalBarcode(sequence: number): string {
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 9_999_999_999)
    throw new Error(`An internal barcode number must be 1 to 9999999999: ${sequence}`);
  const body = INTERNAL_BARCODE_PREFIX + String(sequence).padStart(10, '0');
  return body + String(gtinCheckDigit(body));
}
