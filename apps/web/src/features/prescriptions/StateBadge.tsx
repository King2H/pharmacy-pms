import type { PrescriptionState } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { Badge, type Tone } from '../../components/ui/index.js';

/** What each state asks of the counter: expired needs attention, part given is still owed, open waits. */
const TONE: Record<PrescriptionState, Tone> = {
  open: 'info',
  partly_dispensed: 'warning',
  dispensed: 'neutral',
  expired: 'danger',
  cancelled: 'neutral',
};

export function StateBadge({ state }: { state: PrescriptionState }) {
  const { t } = useTranslation();
  return <Badge tone={TONE[state]}>{t(`prescriptions.states.${state}`)}</Badge>;
}
