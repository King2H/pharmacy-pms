import { useTranslation } from 'react-i18next';
import { DateText } from '../../components/DateText.js';
import { today } from '../../lib/dates.js';
import { useSignedIn } from '../auth/queries.js';

export function HomePage() {
  const { t, i18n } = useTranslation();
  const session = useSignedIn();
  const branch = i18n.language === 'am' ? session.branch.nameAm : session.branch.nameEn;
  return (
    <section aria-labelledby="page-title">
      <h1 id="page-title">{t('home.title')}</h1>
      <p>{t('home.welcome', { name: session.user.fullName })}</p>
      <p>
        {t('home.todayIs')} <DateText value={today()} />
      </p>
      <p>{t('home.branch', { branch })}</p>
    </section>
  );
}
