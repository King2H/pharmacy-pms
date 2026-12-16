import {
  PRODUCT_REFERENCE_FIELDS,
  TAX_RULES_START,
  productRuleIssues,
  type CreateProductRequest,
  type Product,
  type ProductListResponse,
  type ProductQuery,
  type ProductReferenceField,
  type UpdateProductRequest,
} from '@pms/shared';
import { withTransaction, type Queryable } from '../../db/tx.js';
import { AppError, NotFoundError, ValidationError } from '../../lib/errors.js';
import { recordAuditEvent, type AuditActor } from '../audit/index.js';
import { insertFirstTaxCategories } from './taxCategories.repository.js';
import {
  findProduct,
  findProducts,
  genericIsActive,
  insertProduct,
  nextProductCode,
  productCodeExists,
  referenceIsActive,
  updateProduct,
  type ProductColumns,
} from './products.repository.js';

interface Issue {
  path: string[];
  message: string;
}

function refuse(issues: Issue[]): never {
  throw new ValidationError('The request is not valid', {
    issues: issues.map((issue) => ({ path: ['body', ...issue.path], message: issue.message, code: 'custom' })),
  });
}

const REFERENCE_FIELDS = Object.keys(PRODUCT_REFERENCE_FIELDS) as ProductReferenceField[];

/**
 * The references this change sets must exist and be active. A reference the product already had stays allowed
 * after its entry is deactivated: deactivating a list entry does not force every product to change.
 */
async function referenceIssues(
  tx: Queryable,
  changes: Partial<ProductColumns>,
  before?: Partial<ProductColumns>,
): Promise<Issue[]> {
  const issues: Issue[] = [];
  const check = async (field: string, id: string, isActive: (id: string) => Promise<boolean | undefined>) => {
    if (before && before[field as keyof ProductColumns] === id) return;
    const active = await isActive(id);
    if (active === undefined) issues.push({ path: [field], message: 'No such entry' });
    else if (!active) issues.push({ path: [field], message: 'This entry is inactive' });
  };
  if (changes.genericId) await check('genericId', changes.genericId, (id) => genericIsActive(tx, id));
  for (const field of REFERENCE_FIELDS) {
    const id = changes[field];
    if (id) await check(field, id, (value) => referenceIsActive(tx, field, value));
  }
  return issues;
}

/** The stored columns of a product as the API answers it: what an update is merged into. */
function columnsOf(product: Product): ProductColumns {
  return {
    brandName: product.brandName,
    genericId: product.generic?.id ?? null,
    strengthValue: product.strengthValue,
    strengthUnit: product.strengthUnit,
    strengthText: product.strengthText,
    dosageFormId: product.dosageForm?.id ?? null,
    routeId: product.route?.id ?? null,
    categoryId: product.category.id,
    therapeuticClassId: product.therapeuticClass?.id ?? null,
    manufacturerId: product.manufacturer?.id ?? null,
    countryId: product.country?.id ?? null,
    storageConditionId: product.storageCondition?.id ?? null,
    productClass: product.productClass,
    controlledSchedule: product.controlledSchedule,
    efdaRegNo: product.efdaRegNo,
    isActive: product.isActive,
  };
}

const codeTaken = (code: string) =>
  new AppError('ALREADY_EXISTS', `A product with code ${code} already exists`, { field: 'internalCode' });

const isUniqueViolation = (error: unknown) => (error as { code?: string }).code === '23505';

/** Use case: products filtered by search text, category, class and status, a page at a time. */
export async function listProducts(db: Queryable, query: ProductQuery): Promise<ProductListResponse> {
  return findProducts(db, query);
}

export async function getProduct(db: Queryable, id: string): Promise<Product> {
  const product = await findProduct(db, id);
  if (!product) throw new NotFoundError('No such product', { id });
  return product;
}

/**
 * Use case: a new product. Its internal code is the one given (unique, fixed once created) or the next free
 * one of the P000001 series. Its references must exist and be active.
 */
export async function createProduct(db: Queryable, actor: AuditActor, input: CreateProductRequest): Promise<Product> {
  try {
    return await withTransaction(db, async (tx) => {
      const issues = await referenceIssues(tx, input);
      if (issues.length > 0) refuse(issues);
      let internalCode = input.internalCode;
      if (internalCode !== undefined) {
        if (await productCodeExists(tx, internalCode)) throw codeTaken(internalCode);
      } else {
        // Skip numbers someone already typed in as their own code.
        do internalCode = await nextProductCode(tx);
        while (await productCodeExists(tx, internalCode));
      }
      const id = await insertProduct(tx, { ...input, internalCode, userId: actor.userId });
      await insertFirstTaxCategories(
        tx,
        [{ productId: id, category: input.taxCategory }],
        TAX_RULES_START,
        actor.userId,
      );
      const product = (await findProduct(tx, id)) as Product;
      await recordAuditEvent(tx, { actor, action: 'product.created', entityId: id, data: { product } });
      return product;
    });
  } catch (error) {
    if (isUniqueViolation(error) && input.internalCode !== undefined) throw codeTaken(input.internalCode);
    throw error;
  }
}

/**
 * Use case: change a product's attributes or (de)activate it. The rules between fields are checked on the
 * product as it would be stored. Products are never deleted (FR-PRD-8).
 */
export async function updateProductEntry(
  db: Queryable,
  actor: AuditActor,
  id: string,
  input: UpdateProductRequest,
): Promise<Product> {
  return withTransaction(db, async (tx) => {
    const before = await findProduct(tx, id);
    if (!before) throw new NotFoundError('No such product', { id });
    const stored = columnsOf(before);
    const issues = [...productRuleIssues({ ...stored, ...input }), ...(await referenceIssues(tx, input, stored))];
    if (issues.length > 0) refuse(issues);
    await updateProduct(tx, id, { ...input, userId: actor.userId });
    const after = (await findProduct(tx, id)) as Product;
    await recordAuditEvent(tx, {
      actor,
      action: 'product.updated',
      entityId: id,
      data: { internalCode: after.internalCode, before, after },
    });
    return after;
  });
}
