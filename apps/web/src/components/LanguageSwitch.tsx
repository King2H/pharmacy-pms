import { useTranslation } from 'react-i18next';
import { LANGUAGES, rememberLanguage, type Language } from '../i18n/index.js';

const NAMES: Record<Language, string> = { am: 'አማርኛ', en: 'English' };

/**
 * Switches the language at once. `onSave` stores it for a signed-in user (their own preference); before
 * sign-in it is remembered on this computer.
 */
export function LanguageSwitch({ onSave }: { onSave?: (language: Language) => void }) {
  const { t, i18n } = useTranslation();
  return (
    <div className="language-switch" role="group" aria-label={t('common.language')}>
      {LANGUAGES.map((language) => (
        <button
          key={language}
          type="button"
          lang={language}
          aria-pressed={i18n.language === language}
          onClick={() => {
            void i18n.changeLanguage(language);
            rememberLanguage(language);
            onSave?.(language);
          }}
        >
          {NAMES[language]}
        </button>
      ))}
    </div>
  );
}
