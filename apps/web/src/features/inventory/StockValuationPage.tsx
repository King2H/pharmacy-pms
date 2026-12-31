import {
  formatExpiry,
  Money,
  VALUATION_GROUPINGS,
  type StockValuationQuery,
  type StockValuationResponse,
  type ValuationGrouping,
  type ValuationRow,
} from '@pms/shared';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';
import { DateField } from '../../components/DateField.js';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { ReportActions } from '../../components/ReportActions.js';
import {
  EmptyState,
  Field,
  FilterBar,
  PageContainer,
  PageHeader,
  Select,
  Table,
  Td,
  Th,
  TotalRow,
} from '../../components/ui/index.js';
import type { SheetData } from '../../lib/xlsx.js';
import { localName, ReferencePicker, useReferenceEntry, type PickedReference } from '../catalogue/index.js';
import { useLocations, useStockValuation } from './queries.js';

type Language = 'am' | 'en';

interface Column {
  header: string;
  /** Shown on screen. */
  cell: (row: ValuationRow) => string;
  /** Written to the export: plain figures, so a spreadsheet can sum them. */
  raw: (row: ValuationRow) => string;
  number?: true;
  /** The column's total, on screen and in the export; none: the column is not summed. */
  total?: { cell: (total: Total) => string; raw: (total: Total) => string };
}

type Total = StockValuationResponse['total'];

/** The columns of each grouping, shared by the table and the export. */
function columnsOf(groupBy: ValuationGrouping, t: TFunction, language: Language): Column[] {
  const text = (value: (row: ValuationRow) => string) => ({ cell: value, raw: value });
  const product: Column = {
    header: t('valuation.product'),
    ...text((row) => (row.product ? `${row.product.brandName} (${row.product.internalCode})` : '')),
  };
  const category: Column = {
    header: t('valuation.category'),
    ...text((row) => (row.category ? localName(row.category, language) : '')),
  };
  const location: Column = {
    header: t('valuation.location'),
    ...text((row) => (row.location ? localName(row.location, language) : '')),
  };
  const count = (header: string, of: (item: ValuationRow | Total) => number): Column => ({
    header,
    cell: (row) => String(of(row)),
    raw: (row) => String(of(row)),
    number: true,
    total: { cell: (total) => String(of(total)), raw: (total) => String(of(total)) },
  });
  const figures: Column[] = [
    ...(groupBy === 'lot' ? [] : [count(t('valuation.lots'), (item) => item.lots)]),
    count(t('valuation.quantity'), (item) => item.quantity),
    {
      header: t('valuation.value'),
      cell: (row) => Money.of(row.value).format(language),
      raw: (row) => row.value,
      number: true,
      total: { cell: (total) => Money.of(total.value).format(language), raw: (total) => total.value },
    },
  ];
  switch (groupBy) {
    case 'lot':
      return [
        product,
        {
          header: t('valuation.batch'),
          ...text((row) => row.lot?.batchNo ?? ''),
        },
        {
          header: t('valuation.expiry'),
          ...text((row) =>
            row.lot ? formatExpiry({ date: row.lot.expiryDate, precision: row.lot.expiryPrecision }) : '',
          ),
        },
        location,
        category,
        {
          header: t('valuation.unitCost'),
          cell: (row) => (row.lot ? Money.of(row.lot.unitCost).format(language, 4) : ''),
          raw: (row) => row.lot?.unitCost ?? '',
          number: true,
        },
        ...figures,
      ];
    case 'product':
      return [product, category, ...figures];
    case 'location':
      return [location, ...figures];
    case 'category':
      return [category, ...figures];
  }
}

function valuationSheet(data: StockValuationResponse, columns: Column[], t: TFunction): SheetData {
  const total = columns.map((column, i) => column.total?.raw(data.total) ?? (i === 0 ? t('valuation.total') : ''));
  const rows = [columns.map((c) => c.header), ...data.rows.map((row) => columns.map((c) => c.raw(row))), total];
  const numberColumns = columns.flatMap((column, i) => (column.number ? [i] : []));
  return { name: t('valuation.sheet'), rows, numberColumns, widths: columns.map((c) => (c.number ? 14 : 28)) };
}

/**
 * `/stock-valuation` (#69, FR-INV-7): what the branch's stock is worth at the lots' cost, now or at the close of a
 * past business date, by lot, location, product or category; exported to Excel for finance and auditors. The
 * choices live in the address, so a valuation can be bookmarked or shared.
 */
export function StockValuationPage() {
  const { t, i18n } = useTranslation();
  const language: Language = i18n.language === 'am' ? 'am' : 'en';
  const [params, setParams] = useSearchParams();
  const groupParam = params.get('groupBy');
  const groupBy: ValuationGrouping = VALUATION_GROUPINGS.find((g) => g === groupParam) ?? 'product';
  const query: Partial<StockValuationQuery> = {
    groupBy,
    ...(params.get('asOf') ? { asOf: params.get('asOf') as string } : {}),
    ...(params.get('locationId') ? { locationId: params.get('locationId') as string } : {}),
    ...(params.get('categoryId') ? { categoryId: params.get('categoryId') as string } : {}),
  };
  const valuation = useStockValuation(query);
  const locations = useLocations();
  // The category kept in the address is read back by id; one just picked is shown at once.
  const [picked, setPicked] = useState<PickedReference | null>(null);
  const category = useReferenceEntry('categories', picked?.id === query.categoryId ? undefined : query.categoryId);
  const choose = (key: string, value: string | null) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  const columns = columnsOf(groupBy, t, language);

  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader title={<span id="page-title">{t('valuation.title')}</span>} description={t('valuation.explain')} />
        <FilterBar>
          {/* Day, month, year and Today sit on one line: one column is too narrow for them. */}
          <div className="sm:col-span-2">
            <DateField label={t('valuation.asOf')} value={query.asOf ?? null} onChange={(day) => choose('asOf', day)} />
          </div>
          <Field label={t('valuation.groupBy')}>
            <Select value={groupBy} onChange={(e) => choose('groupBy', e.target.value)}>
              {VALUATION_GROUPINGS.map((g) => (
                <option key={g} value={g}>
                  {t(`valuation.groupings.${g}`)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={t('valuation.location')}>
            <Select value={query.locationId ?? ''} onChange={(e) => choose('locationId', e.target.value)}>
              <option value="">{t('valuation.allLocations')}</option>
              {(locations.data ?? []).map((l) => (
                <option key={l.id} value={l.id}>
                  {localName(l, language)}
                </option>
              ))}
            </Select>
          </Field>
          <ReferencePicker
            kind="categories"
            status="all"
            label={t('valuation.category')}
            value={[picked, category.data].find((entry) => entry && entry.id === query.categoryId) ?? null}
            onChange={(entry) => {
              setPicked(entry);
              choose('categoryId', entry?.id ?? null);
            }}
          />
        </FilterBar>
        <QueryState query={valuation}>
          {(data) => (
            <>
              <p role="status" className="mt-0 mb-4 text-body text-text">
                {query.asOf ? t('valuation.atClose') : t('valuation.now')} <DateText value={data.asOf} />:{' '}
                <strong className="font-semibold">{Money.of(data.total.value).format(language)}</strong> ·{' '}
                {t('valuation.lotCount', { count: data.total.lots })} ·{' '}
                {t('valuation.unitCount', { count: data.total.quantity })}
              </p>
              <ReportActions
                file={`stock-valuation-${data.asOf}-${data.groupBy}`}
                disabled={data.rows.length === 0}
                sheet={() => valuationSheet(data, columns, t)}
              />
              {data.rows.length === 0 ? (
                <EmptyState message={t('valuation.none')} />
              ) : (
                <Table label={t('valuation.title')}>
                  <thead>
                    <tr>
                      {columns.map((column) => (
                        <Th key={column.header} numeric={column.number}>
                          {column.header}
                        </Th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((row) => (
                      <tr
                        key={`${row.lot?.id ?? ''}${row.product?.id ?? ''}${row.location?.id ?? ''}${row.category?.id ?? ''}`}
                      >
                        {columns.map((column) => (
                          <Td key={column.header} numeric={column.number}>
                            {column.cell(row)}
                          </Td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <TotalRow>
                      {columns.map((column, i) =>
                        i === 0 ? (
                          <Th key={column.header} scope="row">
                            {t('valuation.total')}
                          </Th>
                        ) : (
                          <Td key={column.header} numeric={column.number}>
                            {column.total?.cell(data.total)}
                          </Td>
                        ),
                      )}
                    </TotalRow>
                  </tfoot>
                </Table>
              )}
            </>
          )}
        </QueryState>
      </section>
    </PageContainer>
  );
}
