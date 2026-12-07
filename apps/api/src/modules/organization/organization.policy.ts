import type { LocationKind } from '@pms/shared';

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
