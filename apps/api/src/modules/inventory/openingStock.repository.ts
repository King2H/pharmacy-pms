import type { OpeningStock } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

export async function insertOpeningStock(
  db: Queryable,
  doc: {
    id: string;
    number: string;
    branchId: string;
    businessDate: string;
    fileName: string | null;
    notes: string | null;
    userId: string | null;
  },
): Promise<void> {
  await db
    .insertInto('opening_stock')
    .values({
      id: doc.id,
      number: doc.number,
      branch_id: doc.branchId,
      business_date: doc.businessDate,
      file_name: doc.fileName,
      notes: doc.notes,
      posted_by: doc.userId,
    })
    .execute();
}

export async function insertOpeningStockLines(
  db: Queryable,
  openingStockId: string,
  lines: readonly {
    lineNo: number;
    productUnitId: string;
    quantity: number;
    unitCost: string;
    lotId: string;
    locationId: string;
  }[],
): Promise<void> {
  for (let start = 0; start < lines.length; start += 1000) {
    await db
      .insertInto('opening_stock_line')
      .values(
        lines.slice(start, start + 1000).map((line) => ({
          opening_stock_id: openingStockId,
          line_no: line.lineNo,
          product_unit_id: line.productUnitId,
          quantity: line.quantity,
          unit_cost: line.unitCost,
          lot_id: line.lotId,
          location_id: line.locationId,
        })),
      )
      .execute();
  }
}

/** The branch's opening stock documents, newest first. */
export async function findOpeningStocks(db: Queryable, branchId: string): Promise<OpeningStock[]> {
  const rows = await sql<OpeningStock & { lines: string }>`
    SELECT o.id, o.number, o.business_date AS "businessDate", o.file_name AS "fileName", o.notes,
           (SELECT count(*) FROM opening_stock_line l WHERE l.opening_stock_id = o.id)::text AS lines,
           to_json(o.posted_at)#>>'{}' AS "postedAt"
    FROM opening_stock o
    WHERE o.branch_id = ${branchId}
    ORDER BY o.posted_at DESC, o.number DESC`.execute(db);
  return rows.rows.map((row) => ({ ...row, lines: Number(row.lines) }));
}
