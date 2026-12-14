import type { ReferenceKind } from '@pms/shared';
import { useQuery } from '@tanstack/react-query';
import type { Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { SearchPicker } from '../../components/SearchPicker.js';
import { catalogueApi } from './api.js';
import { localName } from './labels.js';
import { catalogueKeys } from './queries.js';

export interface PickedReference {
  id: string;
  code: string;
  nameEn: string;
  nameAm: string;
}

/**
 * A reference entry (category, manufacturer, dosage form, …) found by part of its name or code (#96). A form offers
 * active entries only; a filter offers every entry, since old records still carry inactive ones.
 */
export function ReferencePicker({
  kind,
  label,
  value,
  onChange,
  status = 'active',
  error,
  clearable = true,
  required = false,
  inputRef,
  onBlur,
}: {
  kind: ReferenceKind;
  label: string;
  value: PickedReference | null;
  onChange: (entry: PickedReference | null) => void;
  status?: 'active' | 'all';
  error?: string;
  clearable?: boolean;
  required?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  onBlur?: () => void;
}) {
  const { i18n } = useTranslation();
  return (
    <SearchPicker
      label={label}
      value={value}
      onChange={onChange}
      queryKey={[...catalogueKeys.reference(kind), status]}
      search={(search, limit, signal) => catalogueApi.findReferenceEntries(kind, { search, status, limit }, signal)}
      itemKey={(entry) => entry.id}
      itemLabel={(entry) => localName(entry, i18n.language)}
      itemDetail={(entry) => entry.code}
      error={error}
      clearable={clearable}
      required={required}
      inputRef={inputRef}
      onBlur={onBlur}
    />
  );
}

/** The entry of an id kept in the address (a filter), to show its name in the picker. */
export const useReferenceEntry = (kind: ReferenceKind, id: string | undefined) =>
  useQuery({
    queryKey: [...catalogueKeys.reference(kind), 'one', id ?? ''],
    queryFn: ({ signal }) => catalogueApi.referenceEntry(kind, id as string, signal),
    enabled: id !== undefined,
  });
