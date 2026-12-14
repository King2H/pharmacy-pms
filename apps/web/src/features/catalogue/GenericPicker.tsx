import type { Ref } from 'react';
import { SearchPicker } from '../../components/SearchPicker.js';
import { catalogueApi } from './api.js';
import { catalogueKeys } from './queries.js';

export interface PickedGeneric {
  id: string;
  innName: string;
  atcCode?: string | null;
}

/** An active generic (INN), found by part of its name or ATC code (#96). */
export function GenericPicker({
  label,
  value,
  onChange,
  error,
  inputRef,
  onBlur,
}: {
  label: string;
  value: PickedGeneric | null;
  onChange: (generic: PickedGeneric | null) => void;
  error?: string;
  inputRef?: Ref<HTMLInputElement>;
  onBlur?: () => void;
}) {
  return (
    <SearchPicker
      label={label}
      value={value}
      onChange={onChange}
      queryKey={[...catalogueKeys.generics(), 'active']}
      search={(search, limit, signal) => catalogueApi.findGenerics({ search, status: 'active', limit }, signal)}
      itemKey={(generic) => generic.id}
      itemLabel={(generic) => generic.innName}
      itemDetail={(generic) => generic.atcCode}
      error={error}
      clearable
      inputRef={inputRef}
      onBlur={onBlur}
    />
  );
}
