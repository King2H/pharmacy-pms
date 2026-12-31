import { ATTACHMENT_MEDIA_TYPES, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS_PER_RECORD, type Attachment } from '@pms/shared';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { errorMessage } from '../lib/errors.js';
import { DateText } from './DateText.js';
import { fieldError, fieldHint, fieldLabel, fieldStack, fileControl, focusRing } from './ui/styles.js';

const ACCEPT = ATTACHMENT_MEDIA_TYPES.join(',');

/** The words of one kind of record's photos and scans (ADR-0017): a prescription's paper, an expense's receipt. */
export interface AttachmentTexts {
  title: string;
  none: string;
  attach: string;
  hint: string;
  uploading: string;
  tooLarge: string;
  photoOf: (name: string) => string;
}

/** A record's photos and scans, each opened from the server, and a file input to attach another. */
export function AttachmentList({
  attachments,
  fileUrl,
  canAttach,
  upload,
  texts,
}: {
  attachments: readonly Attachment[];
  fileUrl: (attachmentId: string) => string;
  canAttach: boolean;
  upload: { mutate: (file: File) => void; isPending: boolean; error: unknown };
  texts: AttachmentTexts;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [tooLarge, setTooLarge] = useState(false);
  const full = attachments.length >= MAX_ATTACHMENTS_PER_RECORD;
  return (
    <>
      <h2 id={`${id}-title`} className="mt-6 mb-3 text-section font-semibold text-text">
        {texts.title}
      </h2>
      {attachments.length === 0 ? (
        <p className="m-0 mb-4 text-body text-text-muted">{texts.none}</p>
      ) : (
        <ul className="m-0 mb-4 flex list-none flex-wrap gap-3 p-0" aria-labelledby={`${id}-title`}>
          {attachments.map((file) => {
            const url = fileUrl(file.id);
            return (
              <li key={file.id}>
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className={`block rounded text-body text-link ${focusRing}`}
                >
                  {file.mediaType === 'application/pdf' ? (
                    file.fileName
                  ) : (
                    <img
                      src={url}
                      alt={texts.photoOf(file.fileName)}
                      className="block size-40 rounded border border-solid border-border object-cover"
                    />
                  )}
                </a>
                <div className="mt-1 text-small text-text-muted">
                  <DateText value={file.createdAt} dateTime />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {canAttach && !full && (
        <div className={fieldStack}>
          <label htmlFor={id} className={fieldLabel}>
            {texts.attach}
          </label>
          <input
            id={id}
            type="file"
            className={fileControl}
            accept={ACCEPT}
            capture="environment"
            aria-describedby={`${id}-hint`}
            disabled={upload.isPending}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              setTooLarge(file.size > MAX_ATTACHMENT_BYTES);
              if (file.size <= MAX_ATTACHMENT_BYTES) upload.mutate(file);
            }}
          />
          <p id={`${id}-hint`} className={fieldHint}>
            {texts.hint}
          </p>
          {upload.isPending && (
            <p role="status" className="m-0 text-small text-text-muted">
              {texts.uploading}
            </p>
          )}
          {(tooLarge || upload.error != null) && (
            <p role="alert" className={fieldError}>
              {tooLarge ? texts.tooLarge : errorMessage(t, upload.error)}
            </p>
          )}
        </div>
      )}
    </>
  );
}
