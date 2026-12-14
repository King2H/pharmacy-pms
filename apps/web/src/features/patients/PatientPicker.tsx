import { ageOn, type Patient } from '@pms/shared';
import type { Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { SearchPicker } from '../../components/SearchPicker.js';
import { today } from '../../lib/dates.js';
import { patientsApi } from './api.js';
import { patientKeys } from './queries.js';

/**
 * An active patient found by part of the name, patient number, phone or ID number (#109): for the prescription and
 * dispensing screens to come. Each result shows the number, sex and age, so two people of the same name are told apart.
 */
export function PatientPicker({
  label,
  value,
  onChange,
  error,
  clearable = false,
  inputRef,
  onBlur,
}: {
  label: string;
  value: Patient | null;
  onChange: (patient: Patient | null) => void;
  error?: string;
  clearable?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  onBlur?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <SearchPicker
      label={label}
      value={value}
      onChange={onChange}
      queryKey={[...patientKeys.all, 'pick']}
      search={async (search, limit, signal) =>
        (await patientsApi.list({ search: search || undefined, status: 'active', pageSize: limit }, signal)).patients
      }
      itemKey={(patient) => patient.id}
      itemLabel={(patient) => `${patient.fullName} (${patient.code})`}
      itemDetail={(patient) =>
        `${t(`patients.sexes.${patient.sex}`)}, ${t('patients.ageYears', { count: ageOn(patient.birthDate, today()) })}`
      }
      hint={t('patients.searchHint')}
      error={error}
      clearable={clearable}
      required={!clearable}
      inputRef={inputRef}
      onBlur={onBlur}
    />
  );
}
