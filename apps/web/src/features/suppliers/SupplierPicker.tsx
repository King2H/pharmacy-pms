import type { Ref } from 'react';
import { SearchPicker } from '../../components/SearchPicker.js';
import { suppliersApi } from './api.js';
import { supplierKeys } from './queries.js';

export interface PickedSupplier {
  id: string;
  code: string;
  name: string;
}

/**
 * A supplier found by part of its name, code, TIN or licence number (#96). A new document takes an active supplier;
 * a filter or a payment may need one that has been deactivated since.
 */
export function SupplierPicker({
  label,
  value,
  onChange,
  status = 'active',
  error,
  clearable = false,
  disabled = false,
  inputRef,
  onBlur,
}: {
  label: string;
  value: PickedSupplier | null;
  onChange: (supplier: PickedSupplier | null) => void;
  status?: 'active' | 'all';
  error?: string;
  clearable?: boolean;
  disabled?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  onBlur?: () => void;
}) {
  return (
    <SearchPicker
      label={label}
      value={value}
      onChange={onChange}
      queryKey={[...supplierKeys.all, 'pick', status]}
      search={async (search, limit, signal) =>
        (await suppliersApi.list({ search: search || undefined, status, pageSize: limit }, signal)).suppliers
      }
      itemKey={(supplier) => supplier.id}
      itemLabel={(supplier) => `${supplier.name} (${supplier.code})`}
      error={error}
      clearable={clearable}
      disabled={disabled}
      required={!clearable}
      inputRef={inputRef}
      onBlur={onBlur}
    />
  );
}
