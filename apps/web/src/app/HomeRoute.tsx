import type { PermissionCode } from '@pms/shared';
import { useSignedIn } from '../features/auth/index.js';
import { HomePage } from '../features/home/index.js';
import { AlertsPanel } from '../features/inventory/index.js';

/** Who sees the branch's alerts: whoever acts on stock or reads its reports (the API checks the same). */
const ALERT_READERS: readonly PermissionCode[] = [
  'inventory.adjust',
  'batches.block',
  'purchasing.manage',
  'reports.stock',
  'reports.all',
];

/** The home page, with the branch's open alerts under it for those who see them (composed here: #67, #83). */
export function HomeRoute() {
  const { permissions } = useSignedIn();
  return (
    <>
      <HomePage />
      {ALERT_READERS.some((permission) => permissions.includes(permission)) && <AlertsPanel />}
    </>
  );
}
