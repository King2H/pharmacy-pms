import type { Prescriber } from '@pms/shared';
import type { Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { SearchPicker } from '../../components/SearchPicker.js';
import { facilitiesApi, prescribersApi } from './api.js';
import { facilityKeys, prescriberKeys } from './queries.js';

export interface PickedFacility {
  id: string;
  name: string;
  town: string | null;
}

interface PickerProps<T> {
  label: string;
  value: T | null;
  onChange: (value: T | null) => void;
  error?: string;
  clearable?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  onBlur?: () => void;
}

const facilityLabel = (facility: PickedFacility) =>
  facility.town ? `${facility.name}, ${facility.town}` : facility.name;

/** An active health facility found by part of its name or town (#110). */
export function FacilityPicker({ clearable = false, ...props }: PickerProps<PickedFacility>) {
  return (
    <SearchPicker
      {...props}
      queryKey={[...facilityKeys.all, 'pick']}
      search={async (search, limit, signal) =>
        (await facilitiesApi.list({ search: search || undefined, status: 'active', pageSize: limit }, signal))
          .facilities
      }
      itemKey={(facility) => facility.id}
      itemLabel={facilityLabel}
      clearable={clearable}
      required={!clearable}
    />
  );
}

/**
 * An active prescriber found by part of their name or licence number, or their facility's name (#110): for the
 * prescription screens. Each result shows the licence and facility, so two doctors of the same name are told apart.
 */
export function PrescriberPicker({ clearable = false, ...props }: PickerProps<Prescriber>) {
  const { t } = useTranslation();
  return (
    <SearchPicker
      {...props}
      queryKey={[...prescriberKeys.all, 'pick']}
      search={async (search, limit, signal) =>
        (await prescribersApi.list({ search: search || undefined, status: 'active', pageSize: limit }, signal))
          .prescribers
      }
      itemKey={(prescriber) => prescriber.id}
      itemLabel={(prescriber) => prescriber.fullName}
      itemDetail={(prescriber) =>
        [
          prescriber.licenceNumber ?? t('prescribers.noLicence'),
          prescriber.facility ? facilityLabel(prescriber.facility) : null,
        ]
          .filter(Boolean)
          .join(' · ')
      }
      hint={t('prescribers.searchHint')}
      clearable={clearable}
      required={!clearable}
    />
  );
}
