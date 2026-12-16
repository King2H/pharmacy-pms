import type { Attachment, AttachmentMediaType } from '@pms/shared';
import { sql } from 'kysely';
import type { Queryable } from '../../db/tx.js';

const instant = (column: string) =>
  sql<string>`to_char(${sql.ref(column)} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/** What a file is kept with (ADR-0017): a prescription (#111) or an expense (#127). */
export type AttachmentOwnerType = 'prescription' | 'expense';
export interface AttachmentOwner {
  type: AttachmentOwnerType;
  id: string;
}

export async function findAttachments(db: Queryable, owner: AttachmentOwner): Promise<Attachment[]> {
  return db
    .selectFrom('attachment')
    .select([
      'id',
      'file_name as fileName',
      sql<AttachmentMediaType>`media_type`.as('mediaType'),
      'byte_size as byteSize',
      instant('created_at').as('createdAt'),
    ])
    .where('owner_type', '=', owner.type)
    .where('owner_id', '=', owner.id)
    .orderBy('created_at')
    .orderBy('id')
    .execute();
}

export async function countAttachments(db: Queryable, owner: AttachmentOwner): Promise<number> {
  const row = await db
    .selectFrom('attachment')
    .select((eb) => eb.fn.countAll<string>().as('count'))
    .where('owner_type', '=', owner.type)
    .where('owner_id', '=', owner.id)
    .executeTakeFirstOrThrow();
  return Number(row.count);
}

export async function attachmentWithHash(
  db: Queryable,
  owner: AttachmentOwner,
  sha256: string,
): Promise<Attachment | undefined> {
  const found = await db
    .selectFrom('attachment')
    .select('id')
    .where('owner_type', '=', owner.type)
    .where('owner_id', '=', owner.id)
    .where('sha256', '=', sha256)
    .executeTakeFirst();
  if (!found) return undefined;
  return (await findAttachments(db, owner)).find((attachment) => attachment.id === found.id);
}

export async function insertAttachment(
  db: Queryable,
  owner: AttachmentOwner,
  input: { fileName: string; mediaType: AttachmentMediaType; sha256: string; content: Buffer; userId: string | null },
): Promise<string> {
  const row = await db
    .insertInto('attachment')
    .values({
      owner_type: owner.type,
      owner_id: owner.id,
      file_name: input.fileName,
      media_type: input.mediaType,
      byte_size: input.content.length,
      sha256: input.sha256,
      content: input.content,
      created_by: input.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function findAttachmentContent(
  db: Queryable,
  owner: AttachmentOwner,
  attachmentId: string,
): Promise<{ fileName: string; mediaType: AttachmentMediaType; content: Buffer } | undefined> {
  return db
    .selectFrom('attachment')
    .select(['file_name as fileName', sql<AttachmentMediaType>`media_type`.as('mediaType'), 'content'])
    .where('owner_type', '=', owner.type)
    .where('owner_id', '=', owner.id)
    .where('id', '=', attachmentId)
    .executeTakeFirst();
}
