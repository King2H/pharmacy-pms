/**
 * Authorization (#19, Phase 1 §4.1–4.2).
 *
 * - `permission`: the codes the API checks, a snapshot of PERMISSIONS in packages/shared at the time of this
 *   migration. A test compares the table with the registry; new codes come with a new migration. The API's
 *   role can only read it.
 * - `role`: editable bundles of permissions, seeded with the default roles below. Roles are deactivated,
 *   never deleted. A user can have several roles.
 * - `approval`: a second user's approval of something the first may not do alone (append-only).
 * - The installation's first user (created by `npm run create-admin`, so `created_by` is null) becomes an
 *   Administrator.
 */

const PERMISSIONS = [
  ['pos.sell', 'Sell over-the-counter medicines and goods'],
  ['pos.discount', 'Give discounts (up to the limit of the role)'],
  ['pos.void', 'Void a sale in the same shift'],
  ['pos.return', 'Take customer returns and refund'],
  ['shift.own', 'Open and close one’s own shift'],
  ['day.close', 'Close the business day'],
  ['rx.dispense', 'Dispense prescription medicines and verify prescriptions'],
  ['rx.controlled', 'Dispense controlled (narcotic and psychotropic) medicines'],
  ['patients.view', 'See patient records'],
  ['catalog.manage', 'Manage products (not selling prices)'],
  ['prices.change', 'Change selling prices'],
  ['purchasing.manage', 'Purchase orders and receiving'],
  ['inventory.fefo_override', 'Sell from another lot than FEFO picks, with a reason'],
  ['inventory.adjust', 'Stock adjustments (up to the limit of the role)'],
  ['inventory.adjust_approve', 'Approve stock adjustments and counts'],
  ['batches.block', 'Block and unblock batches; quarantine decisions'],
  ['inventory.dispose', 'Record disposals'],
  ['finance.manage', 'Supplier payments and expenses'],
  ['costs.view', 'See costs and profit'],
  ['reports.all', 'All reports'],
  ['reports.stock', 'Stock and expiry reports'],
  ['reports.own_shift', 'Reports of one’s own shift'],
  ['audit.view', 'Read the audit log'],
  ['users.manage', 'Create users, reset passwords, assign roles and branches'],
  ['roles.manage', 'Create and change roles'],
  ['settings.manage', 'Change settings'],
  ['backups.manage', 'Run and restore backups'],
];
const ROLES = [
  {
    code: 'owner',
    nameEn: 'Owner / Manager',
    nameAm: 'ባለቤት / ሥራ አስኪያጅ',
    permissions: PERMISSIONS.map(([code]) => code),
  },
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
      'purchasing.manage',
      'inventory.fefo_override',
      'inventory.adjust',
      'batches.block',
      'inventory.dispose',
      'reports.stock',
      'reports.own_shift',
    ],
  },
  {
    code: 'technician',
    nameEn: 'Druggist / Pharmacy technician',
    nameAm: 'ድራጊስት / የፋርማሲ ቴክኒሻን',
    permissions: ['pos.sell', 'pos.discount', 'shift.own', 'patients.view', 'reports.stock', 'reports.own_shift'],
  },
  {
    code: 'cashier',
    nameEn: 'Cashier',
    nameAm: 'ገንዘብ ተቀባይ',
    permissions: ['pos.sell', 'pos.discount', 'pos.void', 'shift.own', 'reports.own_shift'],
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

// The seed, read by the tests: they compare it with the registry and restore the roles from it between tests.
exports.seed = { PERMISSIONS, ROLES };

exports.up = (pgm) => {
  pgm.sql(`
    CREATE TABLE permission (
      code text PRIMARY KEY CHECK (code ~ '^[a-z]+(\\.[a-z_]+)+$'),
      description text NOT NULL
    );

    CREATE TABLE role (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      code text NOT NULL UNIQUE CHECK (code ~ '^[a-z][a-z0-9_]{1,31}$'),
      name_en text NOT NULL CHECK (btrim(name_en) <> ''),
      name_am text NOT NULL CHECK (btrim(name_am) <> ''),
      is_active boolean NOT NULL DEFAULT true,
      created_by uuid REFERENCES app_user (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE TRIGGER role_updated_at BEFORE UPDATE ON role FOR EACH ROW EXECUTE FUNCTION set_updated_at();

    CREATE TABLE role_permission (
      role_id uuid NOT NULL REFERENCES role (id),
      permission_code text NOT NULL REFERENCES permission (code),
      PRIMARY KEY (role_id, permission_code)
    );

    CREATE TABLE user_role (
      user_id uuid NOT NULL REFERENCES app_user (id),
      role_id uuid NOT NULL REFERENCES role (id),
      created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (user_id, role_id)
    );

    CREATE TABLE approval (
      id uuid PRIMARY KEY DEFAULT uuidv7(),
      branch_id uuid NOT NULL REFERENCES branch (id),
      permission_code text NOT NULL REFERENCES permission (code),
      requested_by uuid NOT NULL REFERENCES app_user (id),
      approved_by uuid NOT NULL REFERENCES app_user (id),
      reason text NOT NULL CHECK (btrim(reason) <> ''),
      subject_type text,
      subject_id uuid,
      details jsonb NOT NULL DEFAULT '{}',
      created_at timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT approval_by_someone_else CHECK (approved_by <> requested_by)
    );

    ALTER TABLE session DROP CONSTRAINT session_ended_reason_check;
    ALTER TABLE session ADD CONSTRAINT session_ended_reason_check CHECK (ended_reason IN
      ('logout', 'switched', 'expired', 'password_changed', 'deactivated', 'access_changed'));

    REVOKE INSERT, UPDATE, DELETE ON permission FROM pms_app;
    REVOKE DELETE ON role FROM pms_app;
    REVOKE UPDATE, DELETE ON approval FROM pms_app;
  `);

  for (const [code, description] of PERMISSIONS) {
    pgm.sql(`INSERT INTO permission (code, description) VALUES (${quote(code)}, ${quote(description)})`);
  }
  for (const role of ROLES) {
    pgm.sql(
      `INSERT INTO role (code, name_en, name_am) VALUES (${quote(role.code)}, ${quote(role.nameEn)}, ${quote(role.nameAm)})`,
    );
    pgm.sql(`
      INSERT INTO role_permission (role_id, permission_code)
      SELECT r.id, p.code FROM role r, unnest(ARRAY[${role.permissions.map(quote).join(', ')}]) AS p(code)
      WHERE r.code = ${quote(role.code)}`);
  }
  pgm.sql(`
    INSERT INTO user_role (user_id, role_id)
    SELECT u.id, r.id FROM app_user u, role r WHERE u.created_by IS NULL AND r.code = 'administrator'`);
};

function quote(text) {
  return `'${text.replace(/'/g, "''")}'`;
}

exports.down = false;
