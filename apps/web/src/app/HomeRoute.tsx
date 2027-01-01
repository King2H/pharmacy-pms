import type { PermissionCode } from '@pms/shared';
import { useSignedIn } from '../features/auth/index.js';
import { Dashboard, HomePage } from '../features/home/index.js';
import { AlertsPanel } from '../features/inventory/index.js';
import { PageContainer } from '../components/ui/index.js';

/** Who sees the branch's alerts: whoever acts on stock or reads its reports (the API checks the same). */
const ALERT_READERS: readonly PermissionCode[] = [
  'inventory.adjust',
  'batches.block',
  'purchasing.manage',
  'reports.stock',
  'reports.all',
];

/**
 * The home page: the dashboard of what needs attention today (#139), then the branch's open alerts for those who see
 * them (composed here: #67, #83).
 */
export function HomeRoute() {
  const { permissions } = useSignedIn();
  return (
    <PageContainer>
      <HomePage />
      <Dashboard />
      {ALERT_READERS.some((permission) => permissions.includes(permission)) && <AlertsPanel />}
    </PageContainer>
  );
}
