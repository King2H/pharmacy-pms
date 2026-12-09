import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { BarcodeSvg } from '../../components/BarcodeSvg.js';
import { QueryState } from '../../components/QueryState.js';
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
      <p className="no-print">
        <Link to={`/products/${id}`}>{t('labels.back')}</Link>
      </p>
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
                  <h1 id="page-title" className="no-print">
                    {t('labels.title', { name: p.brandName })}
                  </h1>
                  {selected === undefined ? (
                    <p className="muted">{t('labels.noBarcode')}</p>
                  ) : (
                    <>
                      <div className="filters no-print">
                        <div className="field">
                          <label htmlFor="label-barcode">{t('labels.barcode')}</label>
                          <select id="label-barcode" value={selected.key} onChange={(e) => setChoice(e.target.value)}>
                            {options.map((option) => (
                              <option key={option.key} value={option.key}>
                                {unitName(option.unit, i18n.language)} · {option.barcode}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="field">
                          <label htmlFor="label-copies">{t('labels.copies')}</label>
                          <input
                            id="label-copies"
                            type="number"
                            min={1}
                            max={100}
                            value={copies}
                            onChange={(e) => setCopies(Number(e.target.value))}
                          />
                        </div>
                        <button type="button" className="primary" onClick={() => window.print()}>
                          {t('labels.print')}
                        </button>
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
