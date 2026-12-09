import type { Product } from '@pms/shared';

type Named = { nameEn: string; nameAm: string };

/** A reference entry's name in the UI language; the other language when it is the only one. */
export function localName(entry: Named | null | undefined, language: string): string {
  if (!entry) return '';
  return language === 'am' ? entry.nameAm : entry.nameEn;
}

/** "500 mg", or a combination product's text. */
export function strengthOf(product: Pick<Product, 'strengthValue' | 'strengthUnit' | 'strengthText'>): string {
  if (product.strengthValue !== null && product.strengthUnit !== null)
    return `${product.strengthValue} ${product.strengthUnit}`;
  return product.strengthText ?? '';
}
