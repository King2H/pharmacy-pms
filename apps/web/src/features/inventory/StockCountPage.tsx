import {
  formatExpiry,
  Money,
  STOCK_COUNT_LINE_FILTERS,
  type StockCount,
  type StockCountLine,
  type StockCountLineQuery,
} from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { localName, unitName, useUnits } from '../catalogue/index.js';
import { useChangeStockCount, useStockCount, useStockCountLines } from './queries.js';
import { useCountScope } from './StockCountsPage.js';

const PAGE_SIZE = 100;
const WHOLE = /^\d{1,9}$/;

/** A count entered on the sheet, not saved yet. */
interface Entry {
  quantity: string;
  unitId: string;
}

/** One stock count (#66): counted blind while open, then reviewed and posted, or sent back. */
export function StockCountPage() {
  const { id = '' } = useParams();
  const count = useStockCount(id);
  return <QueryState query={count}>{(c) => <CountView count={c} />}</QueryState>;
}

function CountView({ count }: { count: StockCount }) {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const scope = useCountScope();
  const change = useChangeStockCount(count.id);
  const [asking, setAsking] = useState<'reopen' | 'cancel' | null>(null);
  const [reason, setReason] = useState('');
  const canCount = permissions.includes('inventory.adjust');
  const canReview = permissions.includes('inventory.adjust_approve');
  const open = count.status === 'open';
  const submitted = count.status === 'submitted';
  const busy = change.act.isPending || change.withReason.isPending || change.signOff.isPending;
  const failure = [change.act, change.withReason].find((m) => m.error)?.error;
  const stale =
    failure instanceof ApiError && failure.code === 'STOCK_COUNT_NOT_VALID' && count.status === 'submitted'
      ? (failure.details.issues as unknown[] | undefined)?.length
      : undefined;
  const language = i18n.language === 'am' ? 'am' : 'en';
  const money = (value: string | null) => (value === null ? '—' : Money.of(value).format(language));
  const none = t('common.none');
  return (
    <section aria-labelledby="page-title">
      <p>
        <Link to="/stock-counts">{t('counts.backToList')}</Link>
      </p>
      <div className="page-head">
        <h1 id="page-title">{t('counts.countTitle', { number: count.number })}</h1>
        <div>
          {open && canCount && (
            <button type="button" className="primary" disabled={busy} onClick={() => change.act.mutate('submit')}>
              {t('counts.submit')}
            </button>
          )}
          {submitted && canReview && (
            <>
              <button type="button" className="primary" disabled={busy} onClick={() => change.act.mutate('post')}>
                {t('counts.post')}
              </button>{' '}
              <button type="button" disabled={busy} onClick={() => setAsking('reopen')}>
                {t('counts.reopen')}
              </button>
            </>
          )}{' '}
          {((open && (canCount || canReview)) || (submitted && canReview)) && (
            <button type="button" disabled={busy} onClick={() => setAsking('cancel')}>
              {t('counts.cancel')}
            </button>
          )}
        </div>
      </div>
      {failure && (
        <p role="alert" className="form-error">
          {errorMessage(t, failure)}
          {stale !== undefined && ` ${t('counts.staleLines', { count: stale })}`}
        </p>
      )}
      {asking && (
        <form
          className="panel"
          onSubmit={(event) => {
            event.preventDefault();
            if (!reason.trim()) return;
            change.withReason.mutate(
              { action: asking, reason: reason.trim() },
              {
                onSuccess: () => {
                  setAsking(null);
                  setReason('');
                },
              },
            );
          }}
        >
          <div className="field">
            <label htmlFor="count-reason">{t(`counts.reasonFor.${asking}`)}</label>
            <input
              id="count-reason"
              value={reason}
              maxLength={500}
              autoFocus
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          <button type="submit" disabled={busy || !reason.trim()}>
            {t(`counts.confirm.${asking}`)}
          </button>{' '}
          <button type="button" onClick={() => setAsking(null)}>
            {t('counts.keep')}
          </button>
        </form>
      )}
      <dl className="details">
        <div>
          <dt>{t('counts.status')}</dt>
          <dd>{t(`counts.statuses.${count.status}`)}</dd>
        </div>
        <div>
          <dt>{t('counts.kind')}</dt>
          <dd>{t(`counts.kinds.${count.kind}`)}</dd>
        </div>
        <div>
          <dt>{t('counts.scope')}</dt>
          <dd>
            {scope(count)}
            {count.chosenProducts.length > 0 &&
              `: ${count.chosenProducts.map((product) => product.brandName).join(', ')}`}
          </dd>
        </div>
        <div>
          <dt>{t('counts.progress')}</dt>
          <dd>{t('counts.countedOf', { counted: count.counted, lines: count.lines })}</dd>
        </div>
        {count.note && (
          <div>
            <dt>{t('counts.note')}</dt>
            <dd>{count.note}</dd>
          </div>
        )}
        <div>
          <dt>{t('counts.startedBy')}</dt>
          <dd>{count.createdBy ?? none}</dd>
        </div>
        <div>
          <dt>{t('counts.counters')}</dt>
          <dd>{count.counters.length > 0 ? count.counters.join(', ') : none}</dd>
        </div>
        {count.submitted && (
          <div>
            <dt>{t('counts.submittedBy')}</dt>
            <dd>{count.submitted.name ?? none}</dd>
          </div>
        )}
        {count.reopenReason && (
          <div>
            <dt>{t('counts.sentBack')}</dt>
            <dd>{count.reopenReason}</dd>
          </div>
        )}
        {count.posted && (
          <div>
            <dt>{t('counts.postedBy')}</dt>
            <dd>{count.posted.name ?? none}</dd>
          </div>
        )}
        {count.cancelled && (
          <div>
            <dt>{t('counts.cancelledBy')}</dt>
            <dd>{t('counts.cancelledWith', { name: count.cancelled.name ?? none, reason: count.cancelReason })}</dd>
          </div>
        )}
      </dl>
      {count.review && (
        <>
          <h2 id="review-title">{t('counts.reviewTitle')}</h2>
          <dl className="details" aria-labelledby="review-title">
            <div>
              <dt>{t('counts.variances')}</dt>
              <dd>{count.review.variances}</dd>
            </div>
            <div>
              <dt>{t('counts.unitsIn')}</dt>
              <dd>{count.review.unitsIn}</dd>
            </div>
            <div>
              <dt>{t('counts.unitsOut')}</dt>
              <dd>{count.review.unitsOut}</dd>
            </div>
            {count.review.valueIn !== null && (
              <div>
                <dt>{t('counts.valueIn')}</dt>
                <dd>{money(count.review.valueIn)}</dd>
              </div>
            )}
            {count.review.valueOut !== null && (
              <div>
                <dt>{t('counts.valueOut')}</dt>
                <dd>{money(count.review.valueOut)}</dd>
              </div>
            )}
          </dl>
          {canReview && submitted && <p className="muted">{t('counts.reviewHint')}</p>}
        </>
      )}
      {count.controlled.lines > 0 && <ControlledSignOff count={count} />}
      <CountSheet count={count} editable={open && canCount} />
    </section>
  );
}

/**
 * The controlled medicines of a count (#114, R4): a pharmacist (rx.controlled) who neither started nor counted it
 * signs them off before it is posted, saying why any differs from the ledger. Sending the count back undoes it.
 */
function ControlledSignOff({ count }: { count: StockCount }) {
  const { t } = useTranslation();
  const { permissions } = useSignedIn();
  const { signOff } = useChangeStockCount(count.id);
  const [note, setNote] = useState('');
  const { lines, variances, signOff: signed } = count.controlled;
  const canSign = count.status === 'submitted' && signed === null && permissions.includes('rx.controlled');
  const needsNote = (variances ?? 0) > 0;
  return (
    <section className="panel" aria-labelledby="controlled-title">
      <h2 id="controlled-title">{t('counts.controlled.title')}</h2>
      <dl className="details">
        <div>
          <dt>{t('counts.controlled.lines')}</dt>
          <dd>{lines}</dd>
        </div>
        {variances !== null && (
          <div>
            <dt>{t('counts.controlled.variances')}</dt>
            <dd>{variances}</dd>
          </div>
        )}
        <div>
          <dt>{t('counts.controlled.signOff')}</dt>
          <dd>
            {signed ? (
              <>
                {t('counts.controlled.signedBy', { name: signed.by ?? t('common.none') })}{' '}
                <DateText value={signed.at} dateTime />
                {signed.note && ` · ${signed.note}`}
              </>
            ) : (
              t('counts.controlled.notSigned')
            )}
          </dd>
        </div>
      </dl>
      {signed === null && count.status !== 'posted' && count.status !== 'cancelled' && (
        <p className="muted">{t('counts.controlled.hint')}</p>
      )}
      {canSign && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (needsNote && !note.trim()) return;
            signOff.mutate(note.trim() || null, { onSuccess: () => setNote('') });
          }}
        >
          <div className="field">
            <label htmlFor="controlled-note">
              {needsNote ? t('counts.controlled.noteRequired') : t('counts.controlled.note')}
            </label>
            <input
              id="controlled-note"
              value={note}
              maxLength={500}
              required={needsNote}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          {signOff.error && (
            <p role="alert" className="form-error">
              {errorMessage(t, signOff.error)}
            </p>
          )}
          <button type="submit" className="primary" disabled={signOff.isPending || (needsNote && !note.trim())}>
            {t('counts.controlled.sign')}
          </button>
        </form>
      )}
    </section>
  );
}

/**
 * The count's lots, product by product. While open it is the counting sheet: blind (no ledger quantities), each lot
 * counted in any unit of its product; once finished, the review, with what the ledger held and the variance.
 */
function CountSheet({ count, editable }: { count: StockCount; editable: boolean }) {
  const { t, i18n } = useTranslation();
  const [query, setQuery] = useState<Partial<StockCountLineQuery>>({ show: 'all', page: 1, pageSize: PAGE_SIZE });
  const [search, setSearch] = useState('');
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const lines = useStockCountLines(count.id, query);
  const { record } = useChangeStockCount(count.id);
  const reviewing = count.review !== null;
  const filters = STOCK_COUNT_LINE_FILTERS.filter((filter) => filter !== 'variance' || reviewing);
  const language = i18n.language === 'am' ? 'am' : 'en';
  const pending = Object.entries(entries).filter(([, entry]) => entry.quantity !== '');
  const invalid = pending.some(([, entry]) => !WHOLE.test(entry.quantity) || !entry.unitId);
  const failure = record.error;

  const save = (all: StockCountLine[]) => {
    const byId = new Map(all.map((line) => [line.id, line]));
    const body = pending.flatMap(([lineId, entry]) => {
      const line = byId.get(lineId);
      return line
        ? [
            {
              lotId: line.lot.id,
              locationId: line.location.id,
              productUnitId: entry.unitId,
              quantity: Number(entry.quantity),
            },
          ]
        : [];
    });
    if (body.length > 0) record.mutate({ lines: body }, { onSuccess: () => setEntries({}) });
  };

  return (
    <>
      <h2 id="sheet-title">{reviewing ? t('counts.linesTitle') : t('counts.sheetTitle')}</h2>
      {editable && <p className="muted">{t('counts.blindHint')}</p>}
      <form
        className="filters"
        role="search"
        aria-label={t('counts.filterLines')}
        onSubmit={(event) => {
          event.preventDefault();
          setQuery((current) => ({ ...current, search: search.trim() || undefined, page: 1 }));
        }}
      >
        <div className="field">
          <label htmlFor="count-search">{t('counts.search')}</label>
          <input
            id="count-search"
            type="search"
            value={search}
            placeholder={t('counts.searchPlaceholder')}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <SelectField
          label={t('counts.show')}
          value={query.show}
          onChange={(event) =>
            setQuery((current) => ({ ...current, show: event.target.value as StockCountLineQuery['show'], page: 1 }))
          }
        >
          {filters.map((filter) => (
            <option key={filter} value={filter}>
              {t(`counts.filtersShow.${filter}`)}
            </option>
          ))}
        </SelectField>
        {count.controlled.lines > 0 && (
          <div className="field">
            <label>
              <input
                type="checkbox"
                checked={query.controlled === true}
                onChange={(event) =>
                  setQuery((current) => ({ ...current, controlled: event.target.checked || undefined, page: 1 }))
                }
              />{' '}
              {t('counts.controlled.only')}
            </label>
          </div>
        )}
        <button type="submit">{t('counts.find')}</button>
      </form>
      {failure && (
        <p role="alert" className="form-error">
          {errorMessage(t, failure)}
        </p>
      )}
      <QueryState query={lines}>
        {({ lines: list, total }) =>
          list.length === 0 ? (
            <p className="muted">{t('counts.noLines')}</p>
          ) : (
            <>
              <table aria-labelledby="sheet-title">
                <thead>
                  <tr>
                    <th scope="col">{t('counts.product')}</th>
                    <th scope="col">{t('counts.lot')}</th>
                    <th scope="col">{t('counts.location')}</th>
                    <th scope="col">{t('counts.counted')}</th>
                    {reviewing && <th scope="col">{t('counts.expected')}</th>}
                    {reviewing && <th scope="col">{t('counts.variance')}</th>}
                    {reviewing && list.some((line) => line.varianceValue !== null) && (
                      <th scope="col">{t('counts.varianceValue')}</th>
                    )}
                    {editable && <th scope="col">{t('counts.enter')}</th>}
                  </tr>
                </thead>
                <tbody>
                  {list.map((line) => (
                    <tr key={line.id}>
                      <td>
                        {line.product.brandName} ({line.product.internalCode})
                      </td>
                      <td>
                        {line.lot.batchNo} ·{' '}
                        {formatExpiry({ date: line.lot.expiryDate, precision: line.lot.expiryPrecision })}
                        {line.lot.batchStatus !== 'ok' && ` · ${t(`batches.statuses.${line.lot.batchStatus}`)}`}
                      </td>
                      <td>{localName(line.location, language)}</td>
                      <td>
                        {line.countedQty === null
                          ? t('counts.notCounted')
                          : t('counts.countedBy', { quantity: line.countedQty, name: line.countedBy ?? '' })}
                      </td>
                      {reviewing && <td>{line.expectedQty ?? '—'}</td>}
                      {reviewing && (
                        <td>
                          {line.variance === null ? '—' : line.variance > 0 ? `+${line.variance}` : line.variance}
                        </td>
                      )}
                      {reviewing && list.some((l) => l.varianceValue !== null) && (
                        <td>{line.varianceValue === null ? '—' : Money.of(line.varianceValue).format(language)}</td>
                      )}
                      {editable && (
                        <td>
                          <EntryCell
                            line={line}
                            entry={entries[line.id]}
                            onChange={(entry) => setEntries((current) => ({ ...current, [line.id]: entry }))}
                          />
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
              {total > list.length && <p className="muted">{t('counts.showing', { shown: list.length, total })}</p>}
              {editable && (
                <p>
                  <button
                    type="button"
                    className="primary"
                    disabled={pending.length === 0 || invalid || record.isPending}
                    onClick={() => save(list)}
                  >
                    {t('counts.save', { count: pending.length })}
                  </button>
                  {invalid && <span className="form-error"> {t('counts.wholeNumber')}</span>}
                </p>
              )}
            </>
          )
        }
      </QueryState>
    </>
  );
}

/** What was counted of one lot, in a unit of its product (the base unit unless another is chosen). */
function EntryCell({
  line,
  entry,
  onChange,
}: {
  line: StockCountLine;
  entry: Entry | undefined;
  onChange: (entry: Entry) => void;
}) {
  const { t, i18n } = useTranslation();
  const units = useUnits(line.product.id);
  const active = (units.data ?? []).filter((unit) => unit.isActive);
  const base = active.find((unit) => unit.factor === 1)?.id ?? active[0]?.id ?? '';
  const current = { quantity: entry?.quantity ?? '', unitId: entry?.unitId || base };
  const label = `${line.product.brandName} ${line.lot.batchNo}`;
  return (
    <span className="inline-fields">
      <input
        inputMode="numeric"
        size={6}
        aria-label={t('counts.quantityOf', { lot: label })}
        value={current.quantity}
        onChange={(event) => onChange({ ...current, quantity: event.target.value.trim() })}
      />{' '}
      <select
        aria-label={t('counts.unitOf', { lot: label })}
        value={current.unitId}
        onChange={(event) => onChange({ ...current, unitId: event.target.value })}
      >
        {active.map((unit) => (
          <option key={unit.id} value={unit.id}>
            {unitName(unit, i18n.language)}
            {unit.factor > 1 && ` (${unit.factor})`}
          </option>
        ))}
      </select>
    </span>
  );
}
