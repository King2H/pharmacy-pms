import { useTranslation } from 'react-i18next';
import { formatDate, formatDateTime } from '../lib/dates.js';
import type { Language } from '../i18n/index.js';
import { useCalendar } from './useCalendar.js';

/** A date (`YYYY-MM-DD`) or an instant (`dateTime`), in the user's calendar and language. */
export function DateText({ value, dateTime = false }: { value: string; dateTime?: boolean }) {
  const { i18n } = useTranslation();
  const calendar = useCalendar();
  const language = i18n.language as Language;
  const text = dateTime ? formatDateTime(value, calendar, language) : formatDate(value, calendar, language);
  return <time dateTime={value}>{text}</time>;
}
