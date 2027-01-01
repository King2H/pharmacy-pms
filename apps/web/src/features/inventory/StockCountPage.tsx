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
import { useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import {
  Button,
  Card,
  Checkbox,
  DetailList,
  EmptyState,
  FilterBar,
  Input,
  PageContainer,
  PageHeader,
  Select,
  Table,
  Td,
  Th,
} from '../../components/ui/index.js';
import {
  fieldError,
  fieldLabel,
  fieldStack,
  formActions,
  formAlert,
  formPanel,
  sectionHeading,
} from '../../components/ui/styles.js';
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
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{ to: '/stock-counts', label: t('counts.backToList') }}
          title={<span id="page-title">{t('counts.countTitle', { number: count.number })}</span>}
          actions={
            <>
              {open && canCount && (
                <Button variant="primary" disabled={busy} onClick={() => change.act.mutate('submit')}>
                  {t('counts.submit')}
                </Button>
              )}
              {submitted && canReview && (
                <>
                  <Button variant="primary" disabled={busy} onClick={() => change.act.mutate('post')}>
                    {t('counts.post')}
                  </Button>
                  <Button disabled={busy} onClick={() => setAsking('reopen')}>
                    {t('counts.reopen')}
                  </Button>
                </>
              )}
              {((open && (canCount || canReview)) || (submitted && canReview)) && (
                <Button disabled={busy} onClick={() => setAsking('cancel')}>
                  {t('counts.cancel')}
                </Button>
              )}
            </>
          }
        />
        {failure && (
          <p role="alert" className={formAlert}>
            {errorMessage(t, failure)}
            {stale !== undefined && ` ${t('counts.staleLines', { count: stale })}`}
          </p>
        )}
        {asking && (
          <form
            className={formPanel}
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
            <div className={`${fieldStack} mb-4 max-w-xl`}>
              <label htmlFor="count-reason" className={fieldLabel}>
                {t(`counts.reasonFor.${asking}`)}
              </label>
              <Input
                id="count-reason"
                value={reason}
                maxLength={500}
                autoFocus
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="submit"
                variant={asking === 'cancel' ? 'danger' : 'primary'}
                disabled={busy || !reason.trim()}
              >
                {t(`counts.confirm.${asking}`)}
              </Button>
              <Button onClick={() => setAsking(null)}>{t('counts.keep')}</Button>
            </div>
          </form>
        )}
        <DetailList
          items={[
            { label: t('counts.status'), value: t(`counts.statuses.${count.status}`) },
            { label: t('counts.kind'), value: t(`counts.kinds.${count.kind}`) },
            {
              label: t('counts.scope'),
              value: (
                <>
                  {scope(count)}
                  {count.chosenProducts.length > 0 &&
                    `: ${count.chosenProducts.map((product) => product.brandName).join(', ')}`}
                </>
              ),
            },
            {
              label: t('counts.progress'),
              value: t('counts.countedOf', { counted: count.counted, lines: count.lines }),
            },
            !!count.note && { label: t('counts.note'), value: count.note },
            { label: t('counts.startedBy'), value: count.createdBy ?? none },
            { label: t('counts.counters'), value: count.counters.length > 0 ? count.counters.join(', ') : none },
            count.submitted && { label: t('counts.submittedBy'), value: count.submitted.name ?? none },
            !!count.reopenReason && { label: t('counts.sentBack'), value: count.reopenReason },
            count.posted && { label: t('counts.postedBy'), value: count.posted.name ?? none },
            count.cancelled && {
              label: t('counts.cancelledBy'),
              value: t('counts.cancelledWith', { name: count.cancelled.name ?? none, reason: count.cancelReason }),
            },
          ]}
        />
        {count.review && (
          <>
            <h2 className={sectionHeading}>{t('counts.reviewTitle')}</h2>
            <DetailList
              label={t('counts.reviewTitle')}
              items={[
                { label: t('counts.variances'), value: count.review.variances },
                { label: t('counts.unitsIn'), value: count.review.unitsIn },
                { label: t('counts.unitsOut'), value: count.review.unitsOut },
                count.review.valueIn !== null && { label: t('counts.valueIn'), value: money(count.review.valueIn) },
                count.review.valueOut !== null && {
                  label: t('counts.valueOut'),
                  value: money(count.review.valueOut),
                },
              ]}
            />
            {canReview && submitted && <p className="-mt-4 mb-6 text-body text-text-muted">{t('counts.reviewHint')}</p>}
          </>
        )}
        {count.controlled.lines > 0 && <ControlledSignOff count={count} />}
        <CountSheet count={count} editable={open && canCount} />
      </section>
    </PageContainer>
  );
}

/** A term and its value inside a card, as a row of DetailList without a card of its own. */
const factRow =
  'grid gap-1 border-0 border-b border-solid border-border py-2 last:border-b-0 sm:grid-cols-[14rem_1fr] sm:gap-4';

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
    <Card title={t('counts.controlled.title')} className="mb-6">
      <dl className="m-0">
        <div className={factRow}>
          <dt className="text-body font-semibold text-text">{t('counts.controlled.lines')}</dt>
          <dd className="m-0 text-body text-text">{lines}</dd>
        </div>
        {variances !== null && (
          <div className={factRow}>
            <dt className="text-body font-semibold text-text">{t('counts.controlled.variances')}</dt>
            <dd className="m-0 text-body text-text">{variances}</dd>
          </div>
        )}
        <div className={factRow}>
          <dt className="text-body font-semibold text-text">{t('counts.controlled.signOff')}</dt>
          <dd className="m-0 text-body text-text">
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
        <p className="mt-4 mb-0 text-body text-text-muted">{t('counts.controlled.hint')}</p>
      )}
      {canSign && (
        <form
          className="mt-4 flex max-w-xl flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (needsNote && !note.trim()) return;
            signOff.mutate(note.trim() || null, { onSuccess: () => setNote('') });
          }}
        >
          <div className={fieldStack}>
            <label htmlFor="controlled-note" className={fieldLabel}>
              {needsNote ? t('counts.controlled.noteRequired') : t('counts.controlled.note')}
            </label>
            <Input
              id="controlled-note"
              value={note}
              maxLength={500}
              required={needsNote}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          {signOff.error && (
            <p role="alert" className={`${formAlert} mb-0`}>
              {errorMessage(t, signOff.error)}
            </p>
          )}
          <div>
            <Button type="submit" variant="primary" disabled={signOff.isPending || (needsNote && !note.trim())}>
              {t('counts.controlled.sign')}
            </Button>
          </div>
        </form>
      )}
    </Card>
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
      <h2 className={sectionHeading}>{reviewing ? t('counts.linesTitle') : t('counts.sheetTitle')}</h2>
      {editable && <p className="mt-0 mb-4 text-body text-text-muted">{t('counts.blindHint')}</p>}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setQuery((current) => ({ ...current, search: search.trim() || undefined, page: 1 }));
        }}
      >
        <FilterBar role="search" label={t('counts.filterLines')}>
          <div className={fieldStack}>
            <label htmlFor="count-search" className={fieldLabel}>
              {t('counts.search')}
            </label>
            <Input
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
            <div className="flex items-end">
              <Checkbox
                checked={query.controlled === true}
                onChange={(event) =>
                  setQuery((current) => ({ ...current, controlled: event.target.checked || undefined, page: 1 }))
                }
                label={t('counts.controlled.only')}
              />
            </div>
          )}
          <div className="flex items-end">
            <Button type="submit">{t('counts.find')}</Button>
          </div>
        </FilterBar>
      </form>
      {failure && (
        <p role="alert" className={formAlert}>
          {errorMessage(t, failure)}
        </p>
      )}
      <QueryState query={lines}>
        {({ lines: list, total }) =>
          list.length === 0 ? (
            <EmptyState message={t('counts.noLines')} />
          ) : (
            <>
              <Table label={reviewing ? t('counts.linesTitle') : t('counts.sheetTitle')}>
                <thead>
                  <tr>
                    <Th>{t('counts.product')}</Th>
                    <Th>{t('counts.lot')}</Th>
                    <Th>{t('counts.location')}</Th>
                    <Th>{t('counts.counted')}</Th>
                    {reviewing && <Th numeric>{t('counts.expected')}</Th>}
                    {reviewing && <Th numeric>{t('counts.variance')}</Th>}
                    {reviewing && list.some((line) => line.varianceValue !== null) && (
                      <Th numeric>{t('counts.varianceValue')}</Th>
                    )}
                    {editable && <Th>{t('counts.enter')}</Th>}
                  </tr>
                </thead>
                <tbody>
                  {list.map((line) => (
                    <tr key={line.id}>
                      <Td>
                        {line.product.brandName} ({line.product.internalCode})
                      </Td>
                      <Td>
                        {line.lot.batchNo} ·{' '}
                        {formatExpiry({ date: line.lot.expiryDate, precision: line.lot.expiryPrecision })}
                        {line.lot.batchStatus !== 'ok' && ` · ${t(`batches.statuses.${line.lot.batchStatus}`)}`}
                      </Td>
                      <Td>{localName(line.location, language)}</Td>
                      <Td>
                        {line.countedQty === null
                          ? t('counts.notCounted')
                          : t('counts.countedBy', { quantity: line.countedQty, name: line.countedBy ?? '' })}
                      </Td>
                      {reviewing && <Td numeric>{line.expectedQty ?? '—'}</Td>}
                      {reviewing && (
                        <Td numeric>
                          {line.variance === null ? '—' : line.variance > 0 ? `+${line.variance}` : line.variance}
                        </Td>
                      )}
                      {reviewing && list.some((l) => l.varianceValue !== null) && (
                        <Td numeric>
                          {line.varianceValue === null ? '—' : Money.of(line.varianceValue).format(language)}
                        </Td>
                      )}
                      {editable && (
                        <Td>
                          <EntryCell
                            line={line}
                            entry={entries[line.id]}
                            onChange={(entry) => setEntries((current) => ({ ...current, [line.id]: entry }))}
                          />
                        </Td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </Table>
              {total > list.length && (
                <p className="mt-0 mb-4 text-body text-text-muted">
                  {t('counts.showing', { shown: list.length, total })}
                </p>
              )}
              {editable && (
                <div className={`${formActions} mt-0`}>
                  <Button
                    variant="primary"
                    disabled={pending.length === 0 || invalid || record.isPending}
                    onClick={() => save(list)}
                  >
                    {t('counts.save', { count: pending.length })}
                  </Button>
                  {invalid && <span className={fieldError}>{t('counts.wholeNumber')}</span>}
                </div>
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
    <span className="flex flex-wrap items-center gap-2">
      <span className="w-24">
        <Input
          inputMode="numeric"
          size={6}
          aria-label={t('counts.quantityOf', { lot: label })}
          value={current.quantity}
          onChange={(event) => onChange({ ...current, quantity: event.target.value.trim() })}
        />
      </span>
      <span className="min-w-32">
        <Select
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
        </Select>
      </span>
    </span>
  );
}
