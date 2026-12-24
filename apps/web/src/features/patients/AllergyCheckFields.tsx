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
      <fieldset className="allergy-check" aria-label={t('allergyCheck.title')}>
        <legend>{t('allergyCheck.title')}</legend>
        <p role="alert" className="form-error">
          {t('allergyCheck.notRecorded')}{' '}
          <Link to={`/patients/${patientId}/edit#allergies`}>{t('allergyCheck.record')}</Link>
        </p>
      </fieldset>
    );
  }
  return (
    <fieldset className="allergy-check" aria-label={t('allergyCheck.title')}>
      <legend>{t('allergyCheck.title')}</legend>
      {value.seen !== null && !acknowledged && (
        <p role="alert" className="form-error">
          {t('allergyCheck.changed')}
        </p>
      )}
      <div className="field">
        <label>
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(event) => onChange({ ...value, seen: event.target.checked ? record.changedAt : null })}
          />{' '}
          {t(record.status === 'no_known' ? 'allergyCheck.ackNoKnown' : 'allergyCheck.ackReviewed')}
        </label>
        {checked && !acknowledged && <p className="field-error">{t('allergyCheck.ackRequired')}</p>}
      </div>
      {warnings.length > 0 && (
        <>
          <div role="alert" className="allergy-warning">
            <p>
              <strong>{t('allergyCheck.warningTitle')}</strong>
            </p>
            <ul>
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
            <p>{t('allergyCheck.overrideExplain')}</p>
          </div>
          <label>
            {t('allergyCheck.reason')}
            <select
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
          {checked && value.reason === '' && <p className="field-error">{t('allergyCheck.reasonRequired')}</p>}
          <label>
            {t('allergyCheck.note')}
            <textarea
              maxLength={500}
              rows={2}
              value={value.note}
              placeholder={t('allergyCheck.noteHint')}
              onChange={(event) => onChange({ ...value, note: event.target.value })}
            />
          </label>
          {checked && value.note.trim() === '' && <p className="field-error">{t('allergyCheck.noteRequired')}</p>}
        </>
      )}
    </fieldset>
  );
}
