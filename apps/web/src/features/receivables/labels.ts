import type { CustomerPayment } from '@pms/shared';

type Method = Pick<CustomerPayment['method'], 'nameEn' | 'nameAm'>;

/** A payment method in the reader's language; English where it has no Amharic name. */
export const methodName = (method: Method, language: string) =>
  language === 'am' && method.nameAm ? method.nameAm : method.nameEn;
