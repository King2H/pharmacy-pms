import type { PrescriptionSummary } from '@pms/shared';
import type { Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { SearchPicker } from '../../components/SearchPicker.js';
import { useCalendar } from '../../components/useCalendar.js';
import type { Language } from '../../i18n/index.js';
import { formatDate } from '../../lib/dates.js';
import { prescriptionsApi } from './api.js';
import { prescriptionKeys } from './queries.js';

/**
 * A prescription that may still be dispensed (open or partly dispensed), found by its number, its serial number, or
 * the patient's or prescriber's name (#112): for the counter. Each result names the patient and the date it was
 * written.
 */
export function PrescriptionPicker({
  label,
  value,
  onChange,
  inputRef,
}: {
  label: string;
  value: PrescriptionSummary | null;
  onChange: (prescription: PrescriptionSummary | null) => void;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const { t, i18n } = useTranslation();
  const calendar = useCalendar();
  return (
    <SearchPicker
      label={label}
      value={value}
      onChange={onChange}
      queryKey={[...prescriptionKeys.all, 'dispensable']}
      search={async (search, limit, signal) =>
        (await prescriptionsApi.list({ search: search || undefined, state: 'active', pageSize: limit }, signal))
          .prescriptions
      }
      itemKey={(prescription) => prescription.id}
      itemLabel={(prescription) => `${prescription.number} — ${prescription.patient.fullName}`}
      itemDetail={(prescription) =>
        [
          prescription.patient.code,
          formatDate(prescription.issueDate, calendar, i18n.language as Language),
          prescription.kind === 'controlled' ? t('prescriptions.kinds.controlled') : null,
        ]
          .filter(Boolean)
          .join(', ')
      }
      hint={t('prescriptions.pickHint')}
      clearable
      inputRef={inputRef}
    />
  );
}
