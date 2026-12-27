import type { Qualification } from './contracts/auth.js';

/**
 * Every permission the API checks (Phase 1 §4.2). The API asks for permission codes, never role names: roles
 * are editable bundles of these. A code is stored in the database and named in roles, so it is never renamed or
 * reused; a new code needs a migration that adds it to the `permission` table (a test compares them).
 *
 * `qualifications`: clinical permissions also need the user's professional qualification, whatever their roles.
 */
export interface PermissionDefinition {
  group: 'sales' | 'clinical' | 'inventory' | 'finance' | 'reports' | 'administration';
  description: string;
  qualifications?: readonly Qualification[];
}

export const PERMISSIONS = {
  'pos.sell': { group: 'sales', description: 'Sell over-the-counter medicines and goods' },
  'pos.discount': { group: 'sales', description: 'Give discounts (up to the limit of the role)' },
  'pos.void': { group: 'sales', description: 'Void a sale in the same shift' },
  'pos.return': { group: 'sales', description: 'Take customer returns and refund' },
  'shift.own': { group: 'sales', description: 'Open and close one’s own shift' },
  'day.close': { group: 'sales', description: 'Close the business day' },
  'sales.late_entry': {
    group: 'sales',
    description: 'Enter paper sales made while the server was down (late entry)',
  },

  'rx.dispense': {
    group: 'clinical',
    description: 'Dispense prescription medicines and verify prescriptions',
    qualifications: ['pharmacist'],
  },
  'rx.controlled': {
    group: 'clinical',
    description: 'Dispense controlled (narcotic and psychotropic) medicines',
    qualifications: ['pharmacist'],
  },
  'patients.view': { group: 'clinical', description: 'See patient records' },
  'patients.manage': { group: 'clinical', description: 'Register and correct patient records' },

  'catalog.manage': { group: 'inventory', description: 'Manage products (not selling prices)' },
  'prices.change': { group: 'inventory', description: 'Change selling prices' },
  'purchasing.manage': { group: 'inventory', description: 'Purchase orders and receiving' },
  'inventory.fefo_override': {
    group: 'inventory',
    description: 'Sell from another lot than FEFO picks, with a reason',
  },
  'inventory.adjust': { group: 'inventory', description: 'Stock adjustments (up to the limit of the role)' },
  'inventory.adjust_approve': { group: 'inventory', description: 'Approve stock adjustments and counts' },
  'batches.block': { group: 'inventory', description: 'Block and unblock batches; quarantine decisions' },
  'batches.correct': {
    group: 'inventory',
    description: 'Correct a lot number or expiry mistyped on a receipt or opening stock',
  },
  'inventory.dispose': { group: 'inventory', description: 'Record disposals' },

  'finance.manage': { group: 'finance', description: 'Supplier payments and expenses' },
  'costs.view': { group: 'finance', description: 'See costs and profit' },
  'payments.reuse_reference': {
    group: 'finance',
    description: 'Accept a payment reference already used (an override)',
  },
  'expenses.record': {
    group: 'finance',
    description: 'Record a cash expense paid from their own shift drawer',
  },

  'reports.all': { group: 'reports', description: 'All reports' },
  'reports.stock': { group: 'reports', description: 'Stock and expiry reports' },
  'reports.own_shift': { group: 'reports', description: 'Reports of one’s own shift' },
  'audit.view': { group: 'reports', description: 'Read the audit log' },

  'users.manage': { group: 'administration', description: 'Create users, reset passwords, assign roles and branches' },
  'roles.manage': { group: 'administration', description: 'Create and change roles' },
  'settings.manage': { group: 'administration', description: 'Change settings' },
  'backups.manage': { group: 'administration', description: 'Run and restore backups' },
} as const satisfies Record<string, PermissionDefinition>;

export type PermissionCode = keyof typeof PERMISSIONS;

export const PERMISSION_CODES = Object.keys(PERMISSIONS) as PermissionCode[];

export function isPermissionCode(code: string): code is PermissionCode {
  return Object.hasOwn(PERMISSIONS, code);
}

/** The qualifications a permission needs, or none. */
export function requiredQualifications(code: PermissionCode): readonly Qualification[] {
  const definition: PermissionDefinition = PERMISSIONS[code];
  return definition.qualifications ?? [];
}

/**
 * The permissions a user can use: those their roles grant, less the clinical ones their qualification does not
 * allow. An owner with every permission still cannot dispense unless registered as a pharmacist.
 */
export function effectivePermissions(granted: Iterable<string>, qualification: Qualification): PermissionCode[] {
  const codes = new Set([...granted].filter(isPermissionCode));
  return PERMISSION_CODES.filter((code) => {
    const needed = requiredQualifications(code);
    return codes.has(code) && (needed.length === 0 || needed.includes(qualification));
  });
}

/**
 * Two-step sign-in (#170, CA-08): a user whose roles grant any of these must enter a code from an authenticator app
 * after the password (owner's decision of 2026-12-26). Anyone else may turn it on.
 */
export const TWO_STEP_PERMISSIONS = [
  'users.manage',
  'roles.manage',
  'settings.manage',
  'backups.manage',
  'prices.change',
  'rx.controlled',
] as const satisfies readonly PermissionCode[];

/**
 * A session opened by a PIN switch is for counter work: these need a sign-in with the password (and the code), so a
 * PIN alone never administers the installation (#170).
 */
export const FULL_SIGN_IN_PERMISSIONS = [
  'users.manage',
  'roles.manage',
  'settings.manage',
  'backups.manage',
] as const satisfies readonly PermissionCode[];

/** Whether a user with these granted permissions must use two-step sign-in. */
export const needsTwoStep = (granted: readonly string[]): boolean =>
  TWO_STEP_PERMISSIONS.some((code) => granted.includes(code));

/** Permissions that let someone keep the installation administrable; at least one active user must hold each. */
export const ADMINISTRATION_PERMISSIONS = ['users.manage', 'roles.manage'] as const satisfies readonly PermissionCode[];

/**
 * The roles a new installation starts with (Phase 1 §4.1–4.2), seeded by migration 0004. They are data: an
 * administrator can change them. The Administrator role has no operational permissions (separation of duties).
 */
export const DEFAULT_ROLES: readonly { code: string; nameEn: string; nameAm: string; permissions: PermissionCode[] }[] =
  [
    { code: 'owner', nameEn: 'Owner / Manager', nameAm: 'ባለቤት / ሥራ አስኪያጅ', permissions: PERMISSION_CODES },
    {
      code: 'administrator',
      nameEn: 'Administrator',
      nameAm: 'አስተዳዳሪ',
      permissions: ['users.manage', 'roles.manage', 'settings.manage', 'backups.manage', 'audit.view'],
    },
    {
      code: 'pharmacist',
      nameEn: 'Pharmacist',
      nameAm: 'ፋርማሲስት',
      permissions: [
        'pos.sell',
        'pos.discount',
        'pos.void',
        'pos.return',
        'shift.own',
        'rx.dispense',
        'rx.controlled',
        'patients.view',
        'patients.manage',
        'purchasing.manage',
        'inventory.fefo_override',
        'inventory.adjust',
        'batches.block',
        'batches.correct',
        'inventory.dispose',
        'reports.stock',
        'reports.own_shift',
        'expenses.record',
        'sales.late_entry',
      ],
    },
    {
      code: 'technician',
      nameEn: 'Druggist / Pharmacy technician',
      nameAm: 'ድራጊስት / የፋርማሲ ቴክኒሻን',
      permissions: [
        'pos.sell',
        'pos.discount',
        'shift.own',
        'patients.view',
        'patients.manage',
        'reports.stock',
        'reports.own_shift',
      ],
    },
    {
      code: 'cashier',
      nameEn: 'Cashier',
      nameAm: 'ገንዘብ ተቀባይ',
      permissions: ['pos.sell', 'pos.discount', 'pos.void', 'shift.own', 'reports.own_shift', 'expenses.record'],
    },
    {
      code: 'inventory_manager',
      nameEn: 'Inventory manager',
      nameAm: 'የክምችት ኃላፊ',
      permissions: [
        'catalog.manage',
        'purchasing.manage',
        'inventory.adjust',
        'inventory.dispose',
        'costs.view',
        'reports.stock',
      ],
    },
    {
      code: 'auditor',
      nameEn: 'Auditor (read-only)',
      nameAm: 'ኦዲተር (ማንበብ ብቻ)',
      permissions: ['costs.view', 'patients.view', 'reports.all', 'audit.view'],
    },
  ];
