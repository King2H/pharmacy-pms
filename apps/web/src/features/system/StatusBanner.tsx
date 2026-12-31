import type { SystemLevel, SystemProblem } from '@pms/shared';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { useCalendar } from '../../components/useCalendar.js';
import { Button, Notice, type NoticeTone } from '../../components/ui/index.js';
import { focusRing } from '../../components/ui/styles.js';
import type { Language } from '../../i18n/index.js';
import { formatDateTime } from '../../lib/dates.js';
import { problemText } from './problemText.js';
import { useSystemStatus } from './queries.js';

const RANK: Record<SystemLevel, number> = { critical: 0, warning: 1, info: 2 };
const TONE: Record<SystemLevel, NoticeTone> = { critical: 'critical', warning: 'warning', info: 'info' };

/** The most serious first; problems of the same level keep the order the status gives them. */
function bySeverity(problems: readonly SystemProblem[]): SystemProblem[] {
  return [...problems].sort((a, b) => RANK[a.level] - RANK[b.level]);
}

/**
 * Across the top of every page, for those who look after backups (#155): what needs action now, such as no backup
 * for more than 26 hours. One line, the most serious problem, with the others one click away (#195), so it does not
 * push the page down. Nothing is shown while the status loads or cannot be read, and nothing is printed.
 */
export function StatusBanner({ enabled }: { enabled: boolean }) {
  const { t, i18n } = useTranslation();
  const calendar = useCalendar();
  const status = useSystemStatus(enabled);
  const [all, setAll] = useState(false);
  const listId = useId();
  const problems = bySeverity(status.data?.problems.filter((problem) => problem.banner) ?? []);
  const [first] = problems;
  if (!enabled || !first) return null;
  const since = (iso: string) => formatDateTime(iso, calendar, i18n.language as Language);
  const text = (problem: SystemProblem) => problemText(t, problem, since);
  const more = problems.length > 1;
  return (
    <div className="print:hidden">
      <Notice
        tone={TONE[first.level]}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {more && (
              <Button variant="quiet" aria-expanded={all} aria-controls={listId} onClick={() => setAll(!all)}>
                {all ? t('system.showFewer') : t('system.showAll', { count: problems.length })}
              </Button>
            )}
            <Link to="/system-status" className={`rounded text-body text-link underline ${focusRing}`}>
              {t('system.openStatus')}
            </Link>
          </div>
        }
      >
        {all ? (
          <ul id={listId} className="m-0 list-disc ps-5">
            {problems.map((problem) => (
              <li key={`${problem.code}-${problem.subject ?? ''}`}>{text(problem)}</li>
            ))}
          </ul>
        ) : (
          <p id={listId} className="m-0">
            {text(first)}
          </p>
        )}
      </Notice>
    </div>
  );
}
