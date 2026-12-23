import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useCalendar } from '../../components/useCalendar.js';
import type { Language } from '../../i18n/index.js';
import { formatDateTime } from '../../lib/dates.js';
import { problemText } from './problemText.js';
import { useSystemStatus } from './queries.js';

/**
 * Across the top of every page, for those who look after backups (#155): what needs action now, such as no backup
 * for more than 26 hours. Nothing is shown while the status loads or cannot be read.
 */
export function StatusBanner({ enabled }: { enabled: boolean }) {
  const { t, i18n } = useTranslation();
  const calendar = useCalendar();
  const status = useSystemStatus(enabled);
  const problems = status.data?.problems.filter((problem) => problem.banner) ?? [];
  if (!enabled || problems.length === 0) return null;
  const since = (iso: string) => formatDateTime(iso, calendar, i18n.language as Language);
  const critical = problems.some((problem) => problem.level === 'critical');
  return (
    <div role={critical ? 'alert' : 'status'} className={critical ? 'status-banner critical' : 'status-banner'}>
      <ul>
        {problems.map((problem) => (
          <li key={`${problem.code}-${problem.subject ?? ''}`}>{problemText(t, problem, since)}</li>
        ))}
      </ul>
      <Link to="/system-status">{t('system.openStatus')}</Link>
    </div>
  );
}
