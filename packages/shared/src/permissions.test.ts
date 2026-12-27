import { describe, expect, it } from 'vitest';
import {
  ADMINISTRATION_PERMISSIONS,
  DEFAULT_ROLES,
  effectivePermissions,
  isPermissionCode,
  needsTwoStep,
  PERMISSION_CODES,
  PERMISSIONS,
  requiredQualifications,
} from './permissions.js';

describe('permission registry', () => {
  it('has codes the database accepts, each described', () => {
    for (const code of PERMISSION_CODES) {
      expect(code).toMatch(/^[a-z]+(\.[a-z_]+)+$/);
      expect(PERMISSIONS[code].description.length).toBeGreaterThan(5);
    }
    expect(isPermissionCode('pos.sell')).toBe(true);
    expect(isPermissionCode('pos.steal')).toBe(false);
    expect(isPermissionCode('toString')).toBe(false);
  });

  it('marks only prescription and controlled dispensing as needing a pharmacist', () => {
    expect(PERMISSION_CODES.filter((code) => requiredQualifications(code).length > 0)).toEqual([
      'rx.dispense',
      'rx.controlled',
    ]);
    expect(requiredQualifications('rx.dispense')).toEqual(['pharmacist']);
    expect(requiredQualifications('pos.sell')).toEqual([]);
  });
});

describe('effectivePermissions', () => {
  it('drops clinical permissions the qualification does not allow, and unknown codes', () => {
    const granted = ['pos.sell', 'rx.dispense', 'rx.controlled', 'retired.permission'];
    expect(effectivePermissions(granted, 'pharmacist')).toEqual(['pos.sell', 'rx.dispense', 'rx.controlled']);
    expect(effectivePermissions(granted, 'druggist')).toEqual(['pos.sell']);
    expect(effectivePermissions(granted, 'none')).toEqual(['pos.sell']);
  });
});

describe('default roles (Phase 1 §4.2)', () => {
  const role = (code: string) => DEFAULT_ROLES.find((r) => r.code === code)?.permissions ?? [];

  it('give the owner everything and the administrator no operational permission', () => {
    expect(role('owner')).toEqual(PERMISSION_CODES);
    expect(role('administrator')).toEqual([
      'users.manage',
      'roles.manage',
      'settings.manage',
      'backups.manage',
      'audit.view',
    ]);
    expect(role('administrator')).toEqual(expect.arrayContaining([...ADMINISTRATION_PERMISSIONS]));
  });

  it('keep clinical and stock work away from cashiers, and the auditor read-only', () => {
    expect(role('cashier')).not.toContain('rx.dispense');
    expect(role('cashier').some((p) => p.startsWith('inventory.'))).toBe(false);
    expect(role('technician')).not.toContain('rx.controlled');
    expect(role('auditor').every((p) => ['costs.view', 'patients.view', 'reports.all', 'audit.view'].includes(p))).toBe(
      true,
    );
  });

  it('use only known permissions, without repeats', () => {
    for (const { code, permissions } of DEFAULT_ROLES) {
      expect({ code, unknown: permissions.filter((p) => !isPermissionCode(p)) }).toEqual({ code, unknown: [] });
      expect(new Set(permissions).size).toBe(permissions.length);
    }
  });
});

describe('two-step sign-in (#170)', () => {
  it('is required by the default Owner, Administrator and Pharmacist roles only', () => {
    const roles = Object.fromEntries(DEFAULT_ROLES.map((role) => [role.code, needsTwoStep(role.permissions)]));
    expect(roles).toEqual({
      owner: true,
      administrator: true,
      pharmacist: true,
      technician: false,
      cashier: false,
      inventory_manager: false,
      auditor: false,
    });
  });
});
