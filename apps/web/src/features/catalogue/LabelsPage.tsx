import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { BarcodeSvg } from '../../components/BarcodeSvg.js';
import { QueryState } from '../../components/QueryState.js';
import { Button, EmptyState, FilterBar, Input, PageHeader, Select } from '../../components/ui/index.js';
import { fieldLabel, fieldStack } from '../../components/ui/styles.js';
import { strengthOf } from './labels.js';
import { useProduct, useUnits } from './queries.js';
import { unitName } from './UnitsSection.js';

/**
 * Shelf and pack labels (#39, FR-PRD-4): a barcode of the product with its name, printed from the browser.
 * The selling price is added with prices (#40).
 */
export function LabelsPage() {
  const { t, i18n } = useTranslation();
  const { id = '' } = useParams();
  const product = useProduct(id);
  const units = useUnits(id);
  const [choice, setChoice] = useState('');
  const [copies, setCopies] = useState(1);
  return (
    <section aria-labelledby="page-title">
      <QueryState query={product}>
        {(p) => (
          <QueryState query={units}>
            {(list) => {
              const options = list.flatMap((unit) =>
                unit.barcodes.map((code) => ({ key: code.id, unit, barcode: code.barcode })),
              );
              const selected = options.find((option) => option.key === choice) ?? options[0];
              const count = Math.min(Math.max(1, Math.trunc(copies) || 1), 100);
              return (
                <>
                  <div className="no-print">
                    <PageHeader
                      back={{ to: `/products/${id}`, label: t('labels.back') }}
                      title={<span id="page-title">{t('labels.title', { name: p.brandName })}</span>}
                    />
                  </div>
                  {selected === undefined ? (
                    <EmptyState message={t('labels.noBarcode')} />
                  ) : (
                    <>
                      <div className="no-print">
                        <FilterBar>
                          <div className={fieldStack}>
                            <label htmlFor="label-barcode" className={fieldLabel}>
                              {t('labels.barcode')}
                            </label>
                            <Select id="label-barcode" value={selected.key} onChange={(e) => setChoice(e.target.value)}>
                              {options.map((option) => (
                                <option key={option.key} value={option.key}>
                                  {unitName(option.unit, i18n.language)} · {option.barcode}
                                </option>
                              ))}
                            </Select>
                          </div>
                          <div className={`${fieldStack} w-28`}>
                            <label htmlFor="label-copies" className={fieldLabel}>
                              {t('labels.copies')}
                            </label>
                            <Input
                              id="label-copies"
                              type="number"
                              min={1}
                              max={100}
                              value={copies}
                              onChange={(e) => setCopies(Number(e.target.value))}
                            />
                          </div>
                          <div>
                            <Button variant="primary" onClick={() => window.print()}>
                              {t('labels.print')}
                            </Button>
                          </div>
                        </FilterBar>
                      </div>
                      <div className="label-sheet">
                        {Array.from({ length: count }, (_, i) => (
                          <div className="label" key={i}>
                            <strong>{p.brandName}</strong>
                            <span>
                              {[strengthOf(p), unitName(selected.unit, i18n.language)].filter(Boolean).join(' · ')}
                            </span>
                            <BarcodeSvg value={selected.barcode} />
                            <span className="label-code">{p.internalCode}</span>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </>
              );
            }}
          </QueryState>
        )}
      </QueryState>
    </section>
  );
}
