import { useTranslation } from 'react-i18next';
import { DateText } from '../../components/DateText.js';
import { today } from '../../lib/dates.js';
import { useSignedIn } from '../auth/index.js';
import { PageHeader } from '../../components/ui/index.js';

export function HomePage() {
  const { t, i18n } = useTranslation();
  const session = useSignedIn();
  const branch = i18n.language === 'am' ? session.branch.nameAm : session.branch.nameEn;
  return (
    <section aria-labelledby="page-title" className="mb-6">
      <PageHeader
        title={<span id="page-title">{t('home.title')}</span>}
        description={t('home.welcome', { name: session.user.fullName })}
      />
      <p className="mt-0 mb-1 text-body text-text">
        {t('home.todayIs')} <DateText value={today()} />
      </p>
      <p className="m-0 text-body text-text">{t('home.branch', { branch })}</p>
    </section>
  );
}
