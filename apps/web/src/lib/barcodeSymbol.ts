import { isValidGtin } from '@pms/shared';

/**
 * Barcode symbols for printing labels (#39): the bars of an EAN-13 or a Code 128 (set B), as modules (true =
 * bar). Pure, so it is unit-tested; BarcodeSvg draws it.
 */
export interface BarcodeSymbol {
  type: 'EAN-13' | 'Code 128';
  modules: boolean[];
}

const EAN_L = [
  '0001101',
  '0011001',
  '0010011',
  '0111101',
  '0100011',
  '0110001',
  '0101111',
  '0111011',
  '0110111',
  '0001011',
];
const EAN_G = [
  '0100111',
  '0110011',
  '0011011',
  '0100001',
  '0011101',
  '0111001',
  '0000101',
  '0010001',
  '0001001',
  '0010111',
];
const EAN_R = [
  '1110010',
  '1100110',
  '1101100',
  '1000010',
  '1011100',
  '1001110',
  '1010000',
  '1000100',
  '1001000',
  '1110100',
];
/** Which of L or G encodes each of the left six digits, chosen by the first digit. */
const EAN_PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

const bits = (pattern: string) => [...pattern].map((c) => c === '1');

export function ean13Modules(code: string): boolean[] {
  if (!/^\d{13}$/.test(code) || !isValidGtin(code)) throw new Error(`Not an EAN-13: ${code}`);
  const digits = [...code].map(Number);
  const parity = EAN_PARITY[digits[0] as number] as string;
  let pattern = '101';
  for (let i = 1; i <= 6; i += 1) {
    const table = parity[i - 1] === 'L' ? EAN_L : EAN_G;
    pattern += table[digits[i] as number];
  }
  pattern += '01010';
  for (let i = 7; i <= 12; i += 1) pattern += EAN_R[digits[i] as number];
  pattern += '101';
  return bits(pattern);
}

/** Code 128 symbols 0–106 as bar and space widths (bar first); 104 is Start B, 106 Stop. */
const CODE128 = [
  '212222',
  '222122',
  '222221',
  '121223',
  '121322',
  '131222',
  '122213',
  '122312',
  '132212',
  '221213',
  '221312',
  '231212',
  '112232',
  '122132',
  '122231',
  '113222',
  '123122',
  '123221',
  '223211',
  '221132',
  '221231',
  '213212',
  '223112',
  '312131',
  '311222',
  '321122',
  '321221',
  '312212',
  '322112',
  '322211',
  '212123',
  '212321',
  '232121',
  '111323',
  '131123',
  '131321',
  '112313',
  '132113',
  '132311',
  '211313',
  '231113',
  '231311',
  '112133',
  '112331',
  '132131',
  '113123',
  '113321',
  '133121',
  '313121',
  '211331',
  '231131',
  '213113',
  '213311',
  '213131',
  '311123',
  '311321',
  '331121',
  '312113',
  '312311',
  '332111',
  '314111',
  '221411',
  '431111',
  '111224',
  '111422',
  '121124',
  '121421',
  '141122',
  '141221',
  '112214',
  '112412',
  '122114',
  '122411',
  '142112',
  '142211',
  '241211',
  '221114',
  '413111',
  '241112',
  '134111',
  '111242',
  '121142',
  '121241',
  '114212',
  '124112',
  '124211',
  '411212',
  '421112',
  '421211',
  '212141',
  '214121',
  '412121',
  '111143',
  '111341',
  '131141',
  '114113',
  '114311',
  '411113',
  '411311',
  '113141',
  '114131',
  '311141',
  '411131',
  '211412',
  '211214',
  '211232',
  '2331112',
];

export const CODE128_PATTERNS: readonly string[] = CODE128;

function widths(pattern: string): boolean[] {
  const out: boolean[] = [];
  [...pattern].forEach((width, index) => {
    for (let i = 0; i < Number(width); i += 1) out.push(index % 2 === 0);
  });
  return out;
}

export function code128Modules(text: string): boolean[] {
  if (!/^[\x20-\x7E]+$/.test(text)) throw new Error('Code 128 set B takes printable ASCII');
  const values = [...text].map((c) => (c.codePointAt(0) as number) - 32);
  const START_B = 104;
  const checksum = values.reduce((sum, value, i) => sum + value * (i + 1), START_B) % 103;
  return [START_B, ...values, checksum, 106].flatMap((value) => widths(CODE128[value] as string));
}

/** EAN-13 for a 13-digit GTIN (and a 12-digit UPC-A, which is an EAN-13 starting with 0); Code 128 otherwise. */
export function barcodeSymbol(code: string): BarcodeSymbol {
  const ean = code.length === 12 && isValidGtin(code) ? `0${code}` : code;
  if (/^\d{13}$/.test(ean) && isValidGtin(ean)) return { type: 'EAN-13', modules: ean13Modules(ean) };
  return { type: 'Code 128', modules: code128Modules(code) };
}
