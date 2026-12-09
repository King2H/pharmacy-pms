import i18next, { type i18n as I18n } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { am } from './am.js';
import { en } from './en.js';

export type Language = 'am' | 'en';

export const LANGUAGES: readonly Language[] = ['am', 'en'];

const STORED_LANGUAGE = 'pms.language';

/** Before sign-in: the language last chosen on this computer, else Amharic. After sign-in, the user's own. */
export function initialLanguage(): Language {
  const stored = globalThis.localStorage?.getItem(STORED_LANGUAGE);
  return stored === 'en' || stored === 'am' ? stored : 'am';
}

export function rememberLanguage(language: Language): void {
  globalThis.localStorage?.setItem(STORED_LANGUAGE, language);
}

/** A ready i18next instance with both languages bundled (it works offline). */
export function createI18n(language: Language = initialLanguage()): I18n {
  const instance = i18next.createInstance();
  void instance.use(initReactI18next).init({
    lng: language,
    fallbackLng: 'en',
    resources: { am: { translation: am }, en: { translation: en } },
    interpolation: { escapeValue: false }, // React escapes
    initAsync: false,
  });
  instance.on('languageChanged', (lng) => {
    document.documentElement.lang = lng;
  });
  document.documentElement.lang = language;
  return instance;
}
