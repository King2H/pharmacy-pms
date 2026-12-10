import { Money } from '@pms/shared';

/** Birr in the reader's language: "ETB 1,250.00" or "1,250.00 ብር". */
export const birr = (amount: string | Money, language: string) =>
  (typeof amount === 'string' ? Money.of(amount) : amount).format(language === 'am' ? 'am' : 'en');
