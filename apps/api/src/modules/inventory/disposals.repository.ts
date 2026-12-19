import type { DisposalMethod, DisposalQuery, DisposalSummary, DisposalWitness, QuarantineLine } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

export async function insertDisposal(
  db: Queryable,
  disposal: {
    id: string;
    number: string;
    branchId: string;
    businessDate: string;
    disposedOn: string;
    method: DisposalMethod;
    methodNote: string | null;
    witnesses: readonly DisposalWitness[];
    authorityReference: string | null;
    note: string | null;
    value: string;
    userId: string | null;
  },
): Promise<void> {
  await db
    .insertInto('disposal')
    .values({
      id: disposal.id,
      number: disposal.number,
      branch_id: disposal.branchId,
      business_date: disposal.businessDate,
      disposed_on: disposal.disposedOn,
      method: disposal.method,
      method_note: disposal.methodNote,
      witnesses: JSON.stringify(disposal.witnesses),
      authority_reference: disposal.authorityReference,
      note: disposal.note,
      value: disposal.value,
      created_by: disposal.userId,
    })
    .execute();
}

export async function insertDisposalLines(
  db: Queryable,
  disposalId: string,
  lines: readonly { id: string; lotId: string; locationId: string; quantity: number; unitCost: string }[],
): Promise<void> {
  await db
    .insertInto('disposal_line')
    .values(
      lines.map((line, index) => ({
        id: line.id,
        disposal_id: disposalId,
        line_no: index + 1,
        lot_id: line.lotId,
        location_id: line.locationId,
        quantity: line.quantity,
        unit_cost: line.unitCost,
      })),
    )
    .execute();
}

export type DisposalSummaryRow = Omit<DisposalSummary, 'value'> & { value: string };

function summaries(db: Queryable, branchId: string) {
  return db
    .selectFrom('disposal as d')
    .leftJoin('app_user as creator', 'creator.id', 'd.created_by')
    .select([
      'd.id',
      'd.number',
      sql<DisposalMethod>`d.method`.as('method'),
      sql<string>`d.disposed_on::text`.as('disposedOn'),
      'd.authority_reference as authorityReference',
      sql<number>`(SELECT count(*)::int FROM disposal_line dl WHERE dl.disposal_id = d.id)`.as('lines'),
      sql<number>`(SELECT coalesce(sum(dl.quantity), 0)::int FROM disposal_line dl WHERE dl.disposal_id = d.id)`.as(
        'quantity',
      ),
      sql<string>`d.value::text`.as('value'),
      'creator.full_name as createdBy',
      sql<string>`to_json(d.created_at)#>>'{}'`.as('createdAt'),
    ])
    .where('d.branch_id', '=', branchId);
}

export type DisposalHeader = Omit<DisposalSummaryRow, 'lines'> & {
  businessDate: string;
  methodNote: string | null;
  witnesses: DisposalWitness[];
  note: string | null;
};

/** The disposal, only if it belongs to the branch. */
export async function findDisposalHeader(
  db: Queryable,
  branchId: string,
  disposalId: string,
): Promise<DisposalHeader | undefined> {
  const row = await summaries(db, branchId)
    .select([
      sql<string>`d.business_date::text`.as('businessDate'),
      'd.method_note as methodNote',
      sql<DisposalWitness[]>`d.witnesses`.as('witnesses'),
      'd.note',
    ])
    .where('d.id', '=', disposalId)
    .executeTakeFirst();
  // The summary's line count is replaced by the lines themselves.
  return row;
}

export type DisposalLineRow = Omit<QuarantineLine, 'unitCost' | 'value'> & { unitCost: string; value: string };

export async function findDisposalLines(db: Queryable, disposalId: string): Promise<DisposalLineRow[]> {
  const rows = await sql<DisposalLineRow>`
    SELECT dl.line_no AS "lineNo",
      jsonb_build_object('id', l.id, 'batchId', b.id, 'batchNo', b.batch_no, 'expiryDate', b.expiry_date,
        'expiryPrecision', b.expiry_precision) AS lot,
      jsonb_build_object('id', p.id, 'internalCode', p.internal_code, 'brandName', p.brand_name) AS product,
      jsonb_build_object('id', loc.id, 'nameEn', loc.name_en, 'nameAm', loc.name_am, 'kind', loc.kind) AS location,
      dl.quantity, dl.unit_cost::text AS "unitCost", (dl.quantity * dl.unit_cost)::text AS value
    FROM disposal_line dl
    JOIN lot l ON l.id = dl.lot_id
    JOIN batch b ON b.id = l.batch_id
    JOIN product p ON p.id = b.product_id
    JOIN location loc ON loc.id = dl.location_id
    WHERE dl.disposal_id = ${disposalId}
    ORDER BY dl.line_no`.execute(db);
  return rows.rows;
}

/** The branch's disposals, newest first. */
export async function findDisposals(
  db: Queryable,
  branchId: string,
  query: DisposalQuery,
): Promise<{ disposals: DisposalSummaryRow[]; total: number; quantity: number; value: string }> {
  let list = summaries(db, branchId);
  let count = db
    .selectFrom('disposal as d')
    .select([
      sql<number>`count(*)::int`.as('total'),
      sql<number>`coalesce(sum((SELECT sum(dl.quantity) FROM disposal_line dl WHERE dl.disposal_id = d.id)), 0)::int`.as(
        'quantity',
      ),
      sql<string>`coalesce(sum(d.value), 0)::text`.as('value'),
    ])
    .where('d.branch_id', '=', branchId);
  if (query.from) {
    list = list.where('d.disposed_on', '>=', query.from);
    count = count.where('d.disposed_on', '>=', query.from);
  }
  if (query.to) {
    list = list.where('d.disposed_on', '<=', query.to);
    count = count.where('d.disposed_on', '<=', query.to);
  }
  const [disposals, counted] = await Promise.all([
    list
      .orderBy('d.created_at', 'desc')
      .orderBy('d.id', 'desc')
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize)
      .execute(),
    count.executeTakeFirstOrThrow(),
  ]);
  return {
    disposals,
    total: Number(counted.total),
    quantity: Number(counted.quantity),
    value: counted.value,
  };
}
