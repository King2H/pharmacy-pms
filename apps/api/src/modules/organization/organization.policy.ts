import { addDays, type LocationKind } from '@pms/shared';

export interface NewLocation {
  nameEn: string;
  nameAm: string;
  kind: LocationKind;
  isDefault: boolean;
}

/**
 * Pure: the locations every new branch starts with, one default of each kind, so receiving, selling and
 * quarantine work before anyone configures more. Names can be changed later.
 */
export function defaultLocations(): NewLocation[] {
  return [
    { nameEn: 'Dispensary', nameAm: 'መሸጫ', kind: 'sellable', isDefault: true },
    { nameEn: 'Store', nameAm: 'መጋዘን', kind: 'store', isDefault: true },
    { nameEn: 'Quarantine', nameAm: 'ማቆያ', kind: 'quarantine', isDefault: true },
  ];
}

/**
 * Pure: the business date a document posted now is dated (#94). The branch's calendar date, unless that day is
 * already closed: then the day after the latest closed one, so what comes after a close goes to the next day.
 */
export function openBusinessDate(today: string, closedThrough: string | null): string {
  return closedThrough !== null && closedThrough >= today ? addDays(closedThrough, 1) : today;
}
