import { formatExpiry, type DispensingLabel, type DispensingLabelSheet } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { errorMessage } from '../../lib/errors.js';
import type { LabelDocument } from './api.js';
import { useLabels, usePrintLabels } from './queries.js';
import { Button, Checkbox, PageHeader } from '../../components/ui/index.js';
import { formAlert, textLink } from '../../components/ui/styles.js';

/**
 * `/sales/:id/labels` and `/dispensing-orders/:id/labels` (#115, FR-RX-6): a dispensing label for each prescription
 * item given, to stick on the pack. Every label carries its captions and directions in both Amharic and English,
 * whatever the screen's language, as a patient may read either. Choose the labels, then print: the print is recorded
 * first, and any print after the first of the dispensing (its order and its sale together) is a reprint, audited.
 */
/** Who may print labels: whoever hands the medicine over (the API's rule for the labels routes). */
export const LABEL_PRINTERS = ['pos.sell', 'rx.dispense', 'rx.controlled'];

export const canPrintLabels = (permissions: readonly string[]) =>
  LABEL_PRINTERS.some((permission) => permissions.includes(permission));

export function DispensingLabelsPage({ type }: { type: LabelDocument['type'] }) {
  const { id = '' } = useParams();
  const document = { type, id };
  const sheet = useLabels(document);
  return <QueryState query={sheet}>{(read) => <LabelsView key={read.document.id} sheet={read} />}</QueryState>;
}

function LabelsView({ sheet }: { sheet: DispensingLabelSheet }) {
  const { t } = useTranslation();
  const { type, id, number } = sheet.document;
  const record = usePrintLabels({ type, id });
  const [chosen, setChosen] = useState<Set<number>>(() => new Set(sheet.labels.map((label) => label.lineNo)));
  const back = type === 'sale' ? `/sales/${id}/receipt` : `/dispensing-orders/${id}`;
  const toggle = (lineNo: number) =>
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(lineNo)) next.delete(lineNo);
      else next.add(lineNo);
      return next;
    });
  const print = () => {
    if (record.isPending || chosen.size === 0) return;
    const lineNos = [...chosen].sort((a, b) => a - b);
    // Labels not chosen stay off the printed page.
    record.mutate(lineNos, { onSuccess: () => window.print() });
  };
  return (
    <article aria-labelledby="page-title">
      <div className="mx-auto w-full max-w-content print:hidden">
        <PageHeader title={<span id="page-title">{t('dispensingLabels.title', { number })}</span>} />
        <p className="mt-0 mb-4 text-body text-text">
          <Link to={back} className={textLink}>
            {t(type === 'sale' ? 'dispensingLabels.backToReceipt' : 'dispensingLabels.backToOrder')}
          </Link>
        </p>
        <p className="mt-0 mb-4 text-body text-text-muted">
          {sheet.prints === 0
            ? t('dispensingLabels.notPrinted')
            : t('dispensingLabels.printed', { count: sheet.prints })}
        </p>
        <fieldset className="m-0 mb-4 border-0 p-0">
          <legend className="mb-2 p-0 text-body font-semibold text-text">{t('dispensingLabels.choose')}</legend>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            {sheet.labels.map((label) => (
              <Checkbox
                key={label.lineNo}
                checked={chosen.has(label.lineNo)}
                onChange={() => toggle(label.lineNo)}
                label={label.product.brandName}
              />
            ))}
          </div>
        </fieldset>
        <Button variant="primary" onClick={print} disabled={record.isPending || chosen.size === 0}>
          {t(sheet.prints === 0 ? 'dispensingLabels.print' : 'dispensingLabels.reprint', { count: chosen.size })}
        </Button>
        {record.error && (
          <p role="alert" className={`${formAlert} mt-4`}>
            {errorMessage(t, record.error)}
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-[4mm] print:gap-0">
        {sheet.labels.map((label) => (
          <PrintedLabel key={label.lineNo} sheet={sheet} label={label} hidden={!chosen.has(label.lineNo)} />
        ))}
      </div>
    </article>
  );
}

/**
 * A dispensing label (#115): 80 × 50 mm, the common pharmacy label, one after the other so a label printer takes one
 * per label and an A4 sheet several. Captions are small; the patient, the medicine and its directions are not.
 */
const labelSheet =
  'box-border min-h-[50mm] w-[80mm] border border-solid border-[#000] bg-[#fff] px-[3mm] py-[2mm] text-[8pt] leading-[1.25] text-[#000] break-inside-avoid print:break-after-page';

/** One label as it prints: every caption in English and Amharic. */
function PrintedLabel({
  sheet,
  label,
  hidden,
}: {
  sheet: DispensingLabelSheet;
  label: DispensingLabel;
  hidden: boolean;
}) {
  const { t } = useTranslation();
  const both = (key: string) =>
    `${t(`dispensingLabels.caption.${key}`, { lng: 'en' })} · ${t(`dispensingLabels.caption.${key}`, { lng: 'am' })}`;
  const named = (value: { nameEn: string; nameAm: string | null }) =>
    value.nameAm && value.nameAm !== value.nameEn ? `${value.nameEn} · ${value.nameAm}` : value.nameEn;
  const row = (key: string, value: string | null) =>
    value ? (
      <div className="flex gap-[1.5mm]">
        <dt className="text-[6.5pt] whitespace-nowrap after:content-[':']">{both(key)}</dt>
        <dd className="m-0 font-semibold">{value}</dd>
      </div>
    ) : null;
  const frequency = label.frequency
    ? label.frequencyText
      ? `${label.frequency}: ${label.frequencyText.en} · ${label.frequencyText.am}`
      : label.frequency
    : null;
  return (
    <section
      className={hidden ? `${labelSheet} print:hidden` : labelSheet}
      aria-label={t('dispensingLabels.labelOf', { name: label.product.brandName })}
    >
      <header className="border-0 border-b border-solid border-[#000] pb-[1mm] text-[7pt]">
        <strong>{named({ nameEn: sheet.pharmacy.nameEn, nameAm: sheet.pharmacy.nameAm })}</strong>
        <div>
          {named(sheet.branch)}
          {sheet.branch.phone && ` · ${sheet.branch.phone}`}
        </div>
      </header>
      <p className="my-[1mm] text-[9pt]">
        <strong>{sheet.patient.fullName}</strong> <span>({sheet.patient.code})</span> <DateText value={sheet.date} />
      </p>
      <p className="my-[1mm] text-[9pt]">
        <strong>
          {label.product.brandName}
          {label.product.strength && ` ${label.product.strength}`}
        </strong>
        {label.product.genericName && ` (${label.product.genericName})`} · {`${label.quantity} ${named(label.unit)}`}
      </p>
      <dl className="m-0">
        {row('dose', label.dose)}
        {row('frequency', frequency)}
        {row('duration', label.duration)}
        {row('route', label.route && named(label.route))}
        {row('instructions', label.instructions)}
        {row('storage', label.storage && named(label.storage))}
        {row(
          'batch',
          label.batches
            .map(
              (batch) =>
                `${batch.batchNo} (${formatExpiry({ date: batch.expiryDate, precision: batch.expiryPrecision })})`,
            )
            .join(', ') || null,
        )}
      </dl>
      <footer className="mt-[1mm] border-0 border-t border-solid border-[#000] pt-[1mm] text-[7pt]">
        {both('prescription')}: {sheet.prescription.number} · {both('pharmacist')}: {sheet.pharmacist.name}
        <div>{both('keepAway')}</div>
      </footer>
    </section>
  );
}
