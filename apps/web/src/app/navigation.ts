import type { PermissionCode } from '@pms/shared';

/**
 * Every page of the signed-in app, and who may open it: the one rule the sidebar and the route guards share.
 * A page without a permission is open to every signed-in user. The API checks the same permissions again;
 * this only keeps people away from pages they could not use.
 */
export interface PageRule {
  path: string;
  /** Key in the `nav` texts. */
  label: 'home' | 'products' | 'generics' | 'reference' | 'markupCaps' | 'users' | 'roles' | 'settings' | 'audit';
  permission?: PermissionCode;
  /** false: a page reached from another (a form), not listed in the sidebar. */
  inMenu?: false;
}

export const PAGES: readonly PageRule[] = [
  { path: '/', label: 'home' },
  { path: '/products', label: 'products' },
  { path: '/products/new', label: 'products', permission: 'catalog.manage', inMenu: false },
  { path: '/products/import', label: 'products', permission: 'catalog.manage', inMenu: false },
  { path: '/products/:id/edit', label: 'products', permission: 'catalog.manage', inMenu: false },
  { path: '/products/:id/labels', label: 'products', permission: 'catalog.manage', inMenu: false },
  { path: '/generics', label: 'generics', permission: 'catalog.manage' },
  { path: '/reference', label: 'reference', permission: 'catalog.manage' },
  { path: '/markup-caps', label: 'markupCaps', permission: 'prices.change' },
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
  return PAGES.filter((page) => page.inMenu !== false && canOpen(page, permissions));
}

export function pageAt(path: string): PageRule {
  const page = PAGES.find((p) => p.path === path);
  if (!page) throw new Error(`No page rule for ${path}`);
  return page;
}
