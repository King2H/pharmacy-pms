import { useQueryClient } from '@tanstack/react-query';
import { useId, useState, type KeyboardEvent, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { control, fieldLabel, fieldStack, pickList, pickOption } from '../../components/ui/styles.js';
import { productListQuery, useProducts } from './queries.js';

export interface PickedProduct {
  id: string;
  brandName: string;
  internalCode: string;
}

const query = (search: string) => ({ search, status: 'active' as const, pageSize: 8 });

/**
 * Find a product by name, code or barcode and add it as a line. Enter takes a scanned barcode or a typed code at
 * once (with the unit the barcode is printed on), or the only product found.
 */
export function ProductPicker({
  onPick,
  inputRef,
  autoFocus = false,
}: {
  onPick: (product: PickedProduct, unitId: string | null) => void;
  /** For a screen that moves the focus here by key (the counter's F2). */
  inputRef?: Ref<HTMLInputElement>;
  autoFocus?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const client = useQueryClient();
  const [search, setSearch] = useState('');
  const pick = (product: PickedProduct, unitId: string | null) => {
    onPick(product, unitId);
    setSearch('');
  };
  const onKeyDown = async (event: KeyboardEvent<HTMLInputElement>) => {
    const text = search.trim();
    if (event.key !== 'Enter' || text === '') return;
    event.preventDefault();
    const found = await client.fetchQuery(productListQuery(query(text)));
    const exact = found.exactMatch;
    const product = exact
      ? found.products.find((p) => p.id === exact.productId)
      : found.total === 1
        ? found.products[0]
        : undefined;
    if (product) pick(product, exact?.unitId ?? null);
  };
  return (
    <div className={fieldStack}>
      <label htmlFor={id} className={fieldLabel}>
        {t('productPicker.label')}
      </label>
      <input
        id={id}
        ref={inputRef}
        autoFocus={autoFocus}
        type="search"
        className={control}
        autoComplete="off"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        onKeyDown={(event) => void onKeyDown(event).catch(() => undefined)}
      />
      {search.trim().length >= 2 && <ProductResults search={search.trim()} onPick={(p) => pick(p, null)} />}
    </div>
  );
}

function ProductResults({ search, onPick }: { search: string; onPick: (product: PickedProduct) => void }) {
  const { t } = useTranslation();
  const products = useProducts(query(search));
  const found = products.data?.products ?? [];
  if (products.isPending) return null;
  return found.length === 0 ? (
    <p className="m-0 text-small text-text-muted">{t('productPicker.none')}</p>
  ) : (
    <ul aria-label={t('productPicker.results')} className={pickList}>
      {found.map((product) => (
        <li key={product.id}>
          <button type="button" className={pickOption} onClick={() => onPick(product)}>
            {product.brandName} ({product.internalCode})
          </button>
        </li>
      ))}
    </ul>
  );
}
