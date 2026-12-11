/** A Gregorian month (YYYY-MM) by name, as printed on packs: "March 2027", "ማርች 2027". */
export function monthName(month: string, language: string): string {
  return new Intl.DateTimeFormat(language === 'am' ? 'am-ET' : 'en-GB', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${month}-01T00:00:00Z`));
}
