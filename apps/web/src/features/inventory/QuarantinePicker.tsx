import { formatExpiry, Money, type QuarantineLineInput, type QuarantineLot } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { ApiError } from '../../lib/api.js';
import { Badge, Input, Table, Td, Th } from '../../components/ui/index.js';
import { fieldError, focusRing } from '../../components/ui/styles.js';
import { localName } from '../catalogue/index.js';

/** What is taken, by `lotId|locationId`: the quantity as typed, in base units. */
export type Picks = Record<string, string>;

const keyOf = (lot: { lotId: string; locationId: string }) => `${lot.lotId}|${lot.locationId}`;
const lotKey = (lot: QuarantineLot) => keyOf({ lotId: lot.lotId, locationId: lot.location.id });
const WHOLE = /^\d{1,9}$/;

/** Whether a typed quantity can be taken from a lot: a whole number from 1 to what it holds. */
export const validQuantity = (text: string, held: number) =>
  WHOLE.test(text.trim()) && Number(text) >= 1 && Number(text) <= held;

/** The lines to send, in the order of the list: the picks that name a lot still listed. */
export function linesOf(lots: readonly QuarantineLot[], picks: Picks): QuarantineLineInput[] {
  return lots.flatMap((lot) => {
    const quantity = picks[lotKey(lot)];
    return quantity === undefined
      ? []
      : [{ lotId: lot.lotId, locationId: lot.location.id, quantity: Number(quantity) }];
  });
}

/** The server's objection to a line, by the key of the lot it names (the lines were sent in `linesOf` order). */
export function lineIssues(error: unknown, sent: readonly QuarantineLineInput[]): Record<string, string> {
  if (!(error instanceof ApiError)) return {};
  const issues: Record<string, string> = {};
  for (const issue of error.issues) {
    const [, lines, index] = issue.path;
    const line = lines === 'lines' && typeof index === 'number' ? sent[index] : undefined;
    if (line) issues[keyOf(line)] = issue.message;
  }
  return issues;
}

/**
 * Stock waiting in Quarantine (#68), to choose what a disposal or a return to the supplier takes: tick a lot, then
 * say how many base units (all of it at first).
 */
export function QuarantinePicker({
  lots,
  picks,
  onChange,
  issues = {},
  labelledBy,
}: {
  lots: readonly QuarantineLot[];
  picks: Picks;
  onChange: (picks: Picks) => void;
  issues?: Record<string, string>;
  labelledBy: string;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'am' ? 'am' : 'en';
  const withCost = lots.some((lot) => lot.unitCost !== null);
  if (lots.length === 0) return <p className="mt-0 mb-4 text-body text-text-muted">{t('quarantine.empty')}</p>;
  const toggle = (lot: QuarantineLot) => {
    const key = lotKey(lot);
    const { [key]: taken, ...rest } = picks;
    onChange(taken === undefined ? { ...picks, [key]: String(lot.quantity) } : rest);
  };
  return (
    <Table labelledBy={labelledBy}>
      <thead>
        <tr>
          <Th>{t('quarantine.take')}</Th>
          <Th>{t('quarantine.product')}</Th>
          <Th>{t('quarantine.batch')}</Th>
          <Th>{t('quarantine.why')}</Th>
          <Th>{t('quarantine.receivedFrom')}</Th>
          <Th numeric>{t('quarantine.held')}</Th>
          <Th>{t('quarantine.quantity')}</Th>
          {withCost && <Th numeric>{t('quarantine.value')}</Th>}
        </tr>
      </thead>
      <tbody>
        {lots.map((lot) => {
          const key = lotKey(lot);
          const taken = picks[key];
          const name = `${lot.product.brandName} ${lot.batchNo}`;
          const invalid = taken !== undefined && !validQuantity(taken, lot.quantity);
          const problem = issues[key] ?? (invalid ? t('quarantine.wholeUpTo', { count: lot.quantity }) : undefined);
          const quantity = taken !== undefined && validQuantity(taken, lot.quantity) ? Number(taken) : 0;
          return (
            <tr key={key}>
              <Td>
                <input
                  type="checkbox"
                  className={`m-0 size-5 shrink-0 cursor-pointer p-0 accent-primary disabled:cursor-not-allowed ${focusRing}`}
                  checked={taken !== undefined}
                  onChange={() => toggle(lot)}
                  aria-label={t('quarantine.takeLot', { lot: name })}
                />
              </Td>
              <Td>
                {lot.product.brandName} ({lot.product.internalCode})
              </Td>
              <Td>
                {lot.batchNo} · {formatExpiry({ date: lot.expiryDate, precision: lot.expiryPrecision })} ·{' '}
                {localName(lot.location, language)}
              </Td>
              <Td>
                <Badge tone={lot.reason === 'held' ? 'info' : 'danger'}>{t(`quarantine.reasons.${lot.reason}`)}</Badge>
              </Td>
              <Td>
                {lot.receivedFrom.number ?? lot.receivedFrom.type}
                {lot.receivedFrom.party && ` · ${lot.receivedFrom.party}`}
              </Td>
              <Td numeric>{lot.quantity}</Td>
              <Td>
                {taken !== undefined && (
                  <div className="w-24">
                    <Input
                      inputMode="numeric"
                      value={taken}
                      onChange={(event) => onChange({ ...picks, [key]: event.target.value })}
                      aria-label={t('quarantine.quantityOf', { lot: name })}
                      aria-invalid={problem ? true : undefined}
                    />
                  </div>
                )}
                {problem && <p className={`${fieldError} mt-1 mb-0`}>{problem}</p>}
              </Td>
              {withCost && (
                <Td numeric>
                  {lot.unitCost === null || quantity === 0
                    ? '—'
                    : Money.of(lot.unitCost).times(quantity).round().format(language)}
                </Td>
              )}
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}
