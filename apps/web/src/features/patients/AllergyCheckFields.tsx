import {
  ALLERGY_OVERRIDE_REASONS,
  allergyCheckProblem,
  allergyWarnings,
  type AllergyCheckInput,
  type AllergyOverrideReason,
  type AllergyRecord,
  type AllergyWarning,
  type DispensedProduct,
} from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { control, fieldError, fieldset, fieldStack, focusRing, legend, textLink } from '../../components/ui/styles.js';

/** A label that wraps its control: the words above it. */
const wrapping = 'm-0 flex min-w-0 flex-col gap-1 text-body font-semibold text-text';
/** What must be done before the sale can go on, read out at once. */
const alertText = 'm-0 text-body font-medium text-danger';

/** What the pharmacist entered: the record version they acknowledged, and an override if a medicine warns. */
export interface AllergyCheckState {
  seen: string | null;
  reason: AllergyOverrideReason | '';
  note: string;
}

export const emptyAllergyCheck: AllergyCheckState = { seen: null, reason: '', note: '' };

/**
 * The check as the server will judge it, by the same shared rule (#160): the warnings for these products, and what
 * still stops the verification. An acknowledgement of an earlier version of the record does not count.
 */
export function allergyCheckOf(
  record: AllergyRecord,
  products: readonly DispensedProduct[],
  state: AllergyCheckState,
): { warnings: AllergyWarning[]; input: AllergyCheckInput | undefined; complete: boolean } {
  const warnings = allergyWarnings(record, products);
  const override =
    warnings.length > 0 && state.reason !== '' && state.note.trim() !== ''
      ? { reason: state.reason, note: state.note.trim() }
      : undefined;
  const input = state.seen === null ? undefined : { recordSeen: state.seen, ...(override ? { override } : {}) };
  return { warnings, input, complete: allergyCheckProblem(record, warnings, input) === null };
}

/**
 * The allergy check at verification (#160, CA-04 §4.1). A patient never asked is sent to record their allergies
 * first. Otherwise the pharmacist acknowledges the record shown above (the patient said they have none, or the entries
 * were reviewed with them), and a medicine of a generic the patient is recorded as allergic to is named, with a reason
 * and a note required to go on. The wording and the reasons are to be signed off by the pilot pharmacist.
 */
export function AllergyCheckFields({
  record,
  patientId,
  products,
  value,
  onChange,
  checked,
}: {
  record: AllergyRecord;
  patientId: string;
  products: readonly DispensedProduct[];
  value: AllergyCheckState;
  onChange: (next: AllergyCheckState) => void;
  /** Whether to show what is missing (after a try to submit). */
  checked: boolean;
}) {
  const { t } = useTranslation();
  const { warnings } = allergyCheckOf(record, products, value);
  const acknowledged = value.seen !== null && value.seen === record.changedAt;

  if (record.status === 'not_recorded') {
    return (
      <fieldset className={fieldset} aria-label={t('allergyCheck.title')}>
        <legend className={legend}>{t('allergyCheck.title')}</legend>
        <p role="alert" className={alertText}>
          {t('allergyCheck.notRecorded')}{' '}
          <Link to={`/patients/${patientId}/edit#allergies`} className={textLink}>
            {t('allergyCheck.record')}
          </Link>
        </p>
      </fieldset>
    );
  }
  return (
    <fieldset className={fieldset} aria-label={t('allergyCheck.title')}>
      <legend className={legend}>{t('allergyCheck.title')}</legend>
      {value.seen !== null && !acknowledged && (
        <p role="alert" className={alertText}>
          {t('allergyCheck.changed')}
        </p>
      )}
      <div className={fieldStack}>
        <label className="m-0 flex cursor-pointer items-start gap-2 text-body text-text">
          <input
            type="checkbox"
            className={`m-0 mt-0.5 size-5 shrink-0 cursor-pointer p-0 accent-primary ${focusRing}`}
            checked={acknowledged}
            onChange={(event) => onChange({ ...value, seen: event.target.checked ? record.changedAt : null })}
          />{' '}
          {t(record.status === 'no_known' ? 'allergyCheck.ackNoKnown' : 'allergyCheck.ackReviewed')}
        </label>
        {checked && !acknowledged && <p className={fieldError}>{t('allergyCheck.ackRequired')}</p>}
      </div>
      {warnings.length > 0 && (
        <>
          <div
            role="alert"
            className="rounded border-2 border-danger bg-danger-subtle px-4 py-3 text-body text-danger-strong"
          >
            <p className="m-0">
              <strong>{t('allergyCheck.warningTitle')}</strong>
            </p>
            <ul className="my-2 ps-5">
              {warnings.map((warning) => (
                <li key={`${warning.allergyId}-${warning.productId}`}>
                  {t('allergyCheck.warning', {
                    brand: warning.brandName,
                    generic: warning.innName,
                    severity: t(`allergies.severities.${warning.severity}`),
                  })}
                </li>
              ))}
            </ul>
            <p className="m-0">{t('allergyCheck.overrideExplain')}</p>
          </div>
          <label className={wrapping}>
            {t('allergyCheck.reason')}
            <select
              className={control}
              value={value.reason}
              onChange={(event) => onChange({ ...value, reason: event.target.value as AllergyOverrideReason | '' })}
            >
              <option value="">{t('allergyCheck.chooseReason')}</option>
              {ALLERGY_OVERRIDE_REASONS.map((reason) => (
                <option key={reason} value={reason}>
                  {t(`allergies.overrideReasons.${reason}`)}
                </option>
              ))}
            </select>
          </label>
          {checked && value.reason === '' && <p className={fieldError}>{t('allergyCheck.reasonRequired')}</p>}
          <label className={wrapping}>
            {t('allergyCheck.note')}
            <textarea
              className={control}
              maxLength={500}
              rows={2}
              value={value.note}
              placeholder={t('allergyCheck.noteHint')}
              onChange={(event) => onChange({ ...value, note: event.target.value })}
            />
          </label>
          {checked && value.note.trim() === '' && <p className={fieldError}>{t('allergyCheck.noteRequired')}</p>}
        </>
      )}
    </fieldset>
  );
}
