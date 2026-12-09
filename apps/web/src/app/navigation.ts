import type { PermissionCode } from '@pms/shared';

/**
 * Every page of the signed-in app, and who may open it: the one rule the sidebar and the route guards share.
 * A page without a permission is open to every signed-in user. The API checks the same permissions again;
 * this only keeps people away from pages they could not use.
 */
export interface PageRule {
  path: string;
  /** Key in the `nav` texts. */
  label: 'home' | 'reference' | 'users' | 'roles' | 'settings' | 'audit';
  permission?: PermissionCode;
}

export const PAGES: readonly PageRule[] = [
  { path: '/', label: 'home' },
  { path: '/reference', label: 'reference', permission: 'catalog.manage' },
  { path: '/users', label: 'users', permission: 'users.manage' },
  { path: '/roles', label: 'roles', permission: 'roles.manage' },
  { path: '/settings', label: 'settings', permission: 'settings.manage' },
  { path: '/audit', label: 'audit', permission: 'audit.view' },
];

export function canOpen(page: PageRule, permissions: readonly string[]): boolean {
  return page.permission === undefined || permissions.includes(page.permission);
}

/** The pages to show in the sidebar, in order. */
export function visiblePages(permissions: readonly string[]): PageRule[] {
  return PAGES.filter((page) => canOpen(page, permissions));
}

export function pageAt(path: string): PageRule {
  const page = PAGES.find((p) => p.path === path);
  if (!page) throw new Error(`No page rule for ${path}`);
  return page;
}
