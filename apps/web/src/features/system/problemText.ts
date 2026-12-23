import type { SystemProblem } from '@pms/shared';
import type { TFunction } from 'i18next';

/** One sentence for a problem, with its moment and job filled in. */
export function problemText(t: TFunction, problem: SystemProblem, since: (iso: string) => string): string {
  return t(`system.problems.${problem.code}`, {
    since: problem.since ? since(problem.since) : t('system.never'),
    subject: problem.subject ? t(`system.jobs.${problem.subject}`, { defaultValue: problem.subject }) : '',
  });
}
