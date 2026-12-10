import { Money } from '@pms/shared';

/** Birr in the reader's language: "ETB 1,250.00" or "1,250.00 ብር". */
export const birr = (amount: string, language: string, decimals = 2) =>
  Money.of(amount).format(language === 'am' ? 'am' : 'en', decimals);

export const localUnit = (unit: { unitNameEn: string; unitNameAm: string | null }, language: string) =>
  language === 'am' && unit.unitNameAm ? unit.unitNameAm : unit.unitNameEn;
