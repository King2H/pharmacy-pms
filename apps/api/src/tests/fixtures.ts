import { createRequire } from 'node:module';
import { sql } from 'kysely';
import { SetupRequestSchema, type SetupRequest } from '@pms/shared';
import { createDatabase, type Database } from '../db/database.js';
import { resolveTestDatabaseUrls } from './testDatabase.js';

/** The test database twice: as the API's user (what the code under test uses) and as the owner (fixtures). */
export function openTestDatabases(options: { max?: number } = {}): { app: Database; owner: Database } {
  const urls = resolveTestDatabaseUrls(process.env);
  return { app: createDatabase(urls.appUrl, options), owner: createDatabase(urls.ownerUrl, { max: 1 }) };
}

interface AuthorizationSeed {
  PERMISSIONS: [code: string, description: string][];
  ROLES: { code: string; nameEn: string; nameAm: string; permissions: string[] }[];
}

const load = createRequire(import.meta.url);

/** Permissions added after 0004, and the default roles they were granted to. */
const laterPermissions = [
  load('../db/migrations/0033_patients.cjs').seed,
  load('../db/migrations/0040_payment_references.cjs').seed,
  load('../db/migrations/0041_expenses.cjs').seed,
  load('../db/migrations/0048_late_entry.cjs').seed,
  load('../db/migrations/0049_batch_correction.cjs').seed,
] as {
  PERMISSIONS: [code: string, description: string][];
  GRANTS: Record<string, string[]>;
}[];

/** What the migrations seed: the permissions and the default roles (0004, with the permissions added since). */
export const authorizationSeed: AuthorizationSeed = (() => {
  const base = load('../db/migrations/0004_authorization.cjs').seed as AuthorizationSeed;
  return {
    PERMISSIONS: [...base.PERMISSIONS, ...laterPermissions.flatMap((later) => later.PERMISSIONS)],
    ROLES: base.ROLES.map((role) => ({
      ...role,
      permissions: [...role.permissions, ...laterPermissions.flatMap((later) => later.GRANTS[role.code] ?? [])],
    })),
  };
})();

/** What migration 0019 seeds: the default roles' adjustment limits (others have 0). */
const adjustmentLimits = (
  createRequire(import.meta.url)('../db/migrations/0019_stock_adjustments.cjs').seed as {
    ADJUSTMENT_LIMITS: Record<string, string | null>;
  }
).ADJUSTMENT_LIMITS;

/** What migration 0027 seeds: the default roles' discount limits (others have 0). */
const discountLimits = (
  createRequire(import.meta.url)('../db/migrations/0027_discounts.cjs').seed as {
    DISCOUNT_LIMITS: Record<string, string | null>;
  }
).DISCOUNT_LIMITS;

type ReferenceSeed = Record<string, { code: string; seed: [code: string, nameEn: string, nameAm: string][] }>;

/** What migration 0006 seeds: the catalogue reference lists, by table. */
export const referenceSeed = createRequire(import.meta.url)('../db/migrations/0006_catalogue_reference.cjs')
  .seed as ReferenceSeed;

type MethodSeed = {
  code: string;
  nameEn: string;
  nameAm: string;
  kind: 'cash' | 'mobile_money' | 'bank_transfer' | 'card' | 'cheque' | 'credit';
  requiresReference: boolean;
  sortOrder: number;
}[];

/** What migrations 0024 and 0042 (cheque) seed: the payment methods every installation starts with. */
export const paymentMethodSeed = [
  ...(createRequire(import.meta.url)('../db/migrations/0024_payment_methods_customers.cjs').seed as MethodSeed),
  ...(createRequire(import.meta.url)('../db/migrations/0042_customer_payments.cjs').METHODS as MethodSeed),
];

/** What migration 0041 seeds: the starter expense categories (code, English, Amharic). */
/** The first tax rates (#129), restored by the reset. */
export const taxSeed = createRequire(import.meta.url)('../db/migrations/0043_tax_configuration.cjs') as {
  TAX_RULES_START: string;
  RATES: { kind: string; ratePercent: string; threshold: string | null }[];
};

export const expenseCategorySeed = createRequire(import.meta.url)('../db/migrations/0041_expenses.cjs').CATEGORIES as [
  code: string,
  nameEn: string,
  nameAm: string,
][];

/**
 * Takes away the reset's override of `security.two_step_required`, so that the installation's own settings are in
 * force (two-step sign-in on, its default; #170). For the suites that look at the settings themselves, and those
 * that test two-step sign-in. Sessions already open keep how they signed in.
 */
export async function useInstalledSettings(owner: Database): Promise<void> {
  await owner.db.deleteFrom('setting').where('key', '=', 'security.two_step_required').execute();
}

/**
 * Empties every business table, as the owner: the API's user may not delete organizations, branches or
 * number series, by design. The default roles go back to what the migration seeded; roles added by tests are
 * removed, and the reference lists, payment methods and expense categories go back to their seed. Add each new business table here. The audit trail is append-only and is not emptied: tests read
 * the events written after the head's `seq` at their start.
 */
export async function resetBusinessData(owner: Database): Promise<void> {
  await owner.db.transaction().execute(async (tx) => {
    await sql`TRUNCATE tax_regime, tax_rate, product_tax_category, alert, expiry_quarantine, low_stock_check, organization, branch, location, setting, document_sequence, user_branch, session, user_recovery_code, user_two_step,
      user_role, approval, role_permission, product_price, price_review, stock_level, category_markup_cap, product_search, product_barcode, product_unit, product,
      generic, supplier, customer, attachment, prescription_item, prescription, prescriber, health_facility, allergy_check, patient_allergy, patient, payment_method, day_close, sale_return_line_lot, sale_return_line, sale_return, sale_void, held_sale_line, held_sale, payment_reference, customer_payment_allocation, customer_payment, expense, expense_category, dispensing_label_print, dispensing_order_line, dispensing_order, receipt_print, sale_receipt, sale_payment, sale_line_lot, sale_line, sale, cash_movement, shift, cash_drawer, supplier_credit_note, supplier_return_line, supplier_return, disposal_line, disposal, supplier_payment_allocation, supplier_payment, supplier_invoice,
      stock_count_line, stock_count_product, stock_count, stock_adjustment_line, stock_adjustment, batch_correction, batch_block, batch_recall_batch, batch_recall, stock_transfer_line, stock_transfer, goods_receipt_line, goods_receipt, purchase_order_line, purchase_order, opening_stock_line, opening_stock, stock_movement, stock_balance, lot, batch`.execute(
      tx,
    );
    // Two-step sign-in (#170) is on by default; the tests sign in administrators with the password alone.
    // useInstalledSettings() takes this away again.
    await tx
      .insertInto('setting')
      .values({ key: 'security.two_step_required', branch_id: null, value: JSON.stringify(false) })
      .execute();
    await sql`ALTER SEQUENCE product_code_seq RESTART`.execute(tx);
    await sql`ALTER SEQUENCE supplier_code_seq RESTART`.execute(tx);
    await sql`ALTER SEQUENCE customer_code_seq RESTART`.execute(tx);
    await sql`ALTER SEQUENCE patient_code_seq RESTART`.execute(tx);
    for (const method of paymentMethodSeed) {
      await tx
        .insertInto('payment_method')
        .values({
          code: method.code,
          name_en: method.nameEn,
          name_am: method.nameAm,
          kind: method.kind,
          requires_reference: method.requiresReference,
          sort_order: method.sortOrder,
        })
        .execute();
    }
    for (const rate of taxSeed.RATES) {
      await tx
        .insertInto('tax_rate')
        .values({
          kind: rate.kind,
          effective_from: taxSeed.TAX_RULES_START,
          rate_percent: rate.ratePercent,
          threshold: rate.threshold,
          reason: 'The rate in force before dated rates (#129)',
        })
        .execute();
    }
    for (const [code, nameEn, nameAm] of expenseCategorySeed) {
      await tx.insertInto('expense_category').values({ code, name_en: nameEn, name_am: nameAm }).execute();
    }
    await sql`ALTER SEQUENCE internal_barcode_seq RESTART`.execute(tx);
    for (const [table, { seed }] of Object.entries(referenceSeed)) {
      // CASCADE: products refer to the lists (and were emptied above).
      await sql`TRUNCATE ${sql.table(table)} CASCADE`.execute(tx);
      for (const [code, nameEn, nameAm] of seed) {
        await sql`INSERT INTO ${sql.table(table)} (code, name_en, name_am) VALUES (${code}, ${nameEn}, ${nameAm})`.execute(
          tx,
        );
      }
    }
    const codes = authorizationSeed.ROLES.map((role) => role.code);
    await tx.deleteFrom('role').where('code', 'not in', codes).execute();
    for (const role of authorizationSeed.ROLES) {
      await tx
        .updateTable('role')
        .set({
          name_en: role.nameEn,
          name_am: role.nameAm,
          is_active: true,
          adjustment_limit: role.code in adjustmentLimits ? adjustmentLimits[role.code] : '0',
          discount_limit_percent: role.code in discountLimits ? discountLimits[role.code] : '0',
          created_by: null,
        })
        .where('code', '=', role.code)
        .execute();
      await tx
        .insertInto('role_permission')
        .columns(['role_id', 'permission_code'])
        .expression((eb) =>
          eb
            .selectFrom('role')
            .select(['id as role_id', sql<string>`unnest(${role.permissions}::text[])`.as('permission_code')])
            .where('code', '=', role.code),
        )
        .execute();
    }
    await tx.deleteFrom('app_user').execute();
  });
}

export function setupRequest(overrides: { branchCode?: string } = {}): SetupRequest {
  return SetupRequestSchema.parse({
    organization: { nameEn: 'Test Pharmacy', nameAm: 'ሙከራ ፋርማሲ', licenceType: 'pharmacy', taxRegime: 'turnover_tax' },
    branch: { code: overrides.branchCode ?? 'B01', nameEn: 'Main branch', nameAm: 'ዋና ቅርንጫፍ' },
  });
}

/** Postgres error code of a failed statement ('23505' unique violation, '42501' permission denied, …). */
export async function pgErrorCode(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    return (error as { code?: string }).code;
  }
  throw new Error('Expected the statement to fail');
}
