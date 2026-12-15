import type { ProductClass } from '@pms/shared';
import type { Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { SearchPicker } from '../../components/SearchPicker.js';
import { catalogueApi } from './api.js';
import { catalogueKeys } from './queries.js';

export interface ChosenProduct {
  id: string;
  brandName: string;
  internalCode: string;
  productClass: ProductClass | string;
}

/**
 * An active product chosen for a form field (a prescribed brand, a register's product), found by part of its name
 * or code; only of one class when `productClass` is given (the controlled register's controlled medicines).
 */
export function ProductChoicePicker({
  label,
  value,
  onChange,
  error,
  inputRef,
  onBlur,
  productClass,
}: {
  label: string;
  productClass?: ProductClass;
  value: ChosenProduct | null;
  onChange: (product: ChosenProduct | null) => void;
  error?: string;
  inputRef?: Ref<HTMLInputElement>;
  onBlur?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <SearchPicker
      label={label}
      value={value}
      onChange={onChange}
      queryKey={[...catalogueKeys.all, 'product-choice', productClass ?? 'any']}
      search={async (search, limit, signal) =>
        (await catalogueApi.products({ search, status: 'active', pageSize: limit, productClass }, signal)).products
      }
      itemKey={(product) => product.id}
      itemLabel={(product) => product.brandName}
      itemDetail={(product) =>
        product.productClass === 'controlled'
          ? `${product.internalCode} · ${t('products.classes.controlled')}`
          : product.internalCode
      }
      error={error}
      inputRef={inputRef}
      onBlur={onBlur}
    />
  );
}
