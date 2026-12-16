import { createHash } from 'node:crypto';
import {
  isAttachmentMediaType,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_RECORD,
  type Attachment,
  type AttachmentMediaType,
} from '@pms/shared';
import type { Queryable } from '../../db/tx.js';
import { AppError, ValidationError } from '../../lib/errors.js';
import {
  attachmentWithHash,
  countAttachments,
  insertAttachment,
  type AttachmentOwner,
} from './attachments.repository.js';

/** The first bytes each kind of file starts with: a file must be what it says it is. */
function looksLike(mediaType: AttachmentMediaType, content: Buffer): boolean {
  const starts = (...bytes: number[]) => bytes.every((byte, index) => content[index] === byte);
  switch (mediaType) {
    case 'image/jpeg':
      return starts(0xff, 0xd8, 0xff);
    case 'image/png':
      return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case 'image/webp':
      return (
        content.subarray(0, 4).toString('latin1') === 'RIFF' && content.subarray(8, 12).toString('latin1') === 'WEBP'
      );
    case 'application/pdf':
      return content.subarray(0, 5).toString('latin1') === '%PDF-';
  }
}

const fileIssue = (message: string) =>
  new ValidationError(message, { issues: [{ path: ['body'], message, code: 'custom' }] });

/** An uploaded file, checked: a photo or scan of a known kind, within the size limit, as its bytes say. */
export interface CheckedFile {
  fileName: string;
  mediaType: AttachmentMediaType;
  content: Buffer;
  sha256: string;
}

/** Checks an upload before its transaction (ADR-0017). */
export function checkFile(input: { fileName: string; mediaType: string | undefined; content: unknown }): CheckedFile {
  const mediaType = input.mediaType?.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!isAttachmentMediaType(mediaType)) throw fileIssue('Attach a JPEG, PNG or WebP photo, or a PDF scan');
  const content = input.content;
  if (!Buffer.isBuffer(content) || content.length === 0) throw fileIssue('The file is empty');
  if (content.length > MAX_ATTACHMENT_BYTES) {
    throw new AppError('PAYLOAD_TOO_LARGE', 'The file is larger than 5 MB');
  }
  if (!looksLike(mediaType, content)) throw fileIssue(`The file is not a ${mediaType} file`);
  return { fileName: input.fileName, mediaType, content, sha256: createHash('sha256').update(content).digest('hex') };
}

/**
 * In the owner's transaction, with the owner locked: keeps the file with its record. The same file twice is kept
 * once (the second upload answers with the first, `created` false); a record keeps at most 10 files.
 */
export async function storeAttachment(
  tx: Queryable,
  owner: AttachmentOwner,
  file: CheckedFile,
  userId: string | null,
): Promise<{ attachment: Attachment; created: boolean }> {
  const earlier = await attachmentWithHash(tx, owner, file.sha256);
  if (earlier) return { attachment: earlier, created: false };
  if ((await countAttachments(tx, owner)) >= MAX_ATTACHMENTS_PER_RECORD) {
    throw new AppError('ATTACHMENT_LIMIT', `A record has at most ${MAX_ATTACHMENTS_PER_RECORD} attachments`, {
      limit: MAX_ATTACHMENTS_PER_RECORD,
    });
  }
  await insertAttachment(tx, owner, { ...file, userId });
  return { attachment: (await attachmentWithHash(tx, owner, file.sha256)) as Attachment, created: true };
}
