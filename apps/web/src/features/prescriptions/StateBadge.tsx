import type { PrescriptionState } from '@pms/shared';
import { useTranslation } from 'react-i18next';

/** What each state asks of the counter: expired needs attention, part given is still owed, open waits. */
const TONE: Record<PrescriptionState, string> = {
  open: 'watch',
  partly_dispensed: 'soon',
  dispensed: '',
  expired: 'urgent',
  cancelled: '',
};

export function StateBadge({ state }: { state: PrescriptionState }) {
  const { t } = useTranslation();
  return <span className={`badge ${TONE[state]}`.trim()}>{t(`prescriptions.states.${state}`)}</span>;
}
