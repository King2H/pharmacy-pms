import { MAX_QUANTITY, barcodeProblem, type ProductUnit } from '@pms/shared';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { useUnitChanges, useUnits } from './queries.js';

export const unitName = (unit: { nameEn: string; nameAm: string | null }, language: string) =>
  language === 'am' && unit.nameAm ? unit.nameAm : unit.nameEn;

/** A product's units and barcodes (#39): shown to everyone, changed by catalogue managers. */
export function UnitsSection({ productId, canManage }: { productId: string; canManage: boolean }) {
  const { t, i18n } = useTranslation();
  const units = useUnits(productId);
  const changes = useUnitChanges(productId);
  const failure = [changes.update, changes.addBarcode, changes.removeBarcode].find((m) => m.error)?.error;
  return (
    <section aria-labelledby="units-title">
      <div className="page-head">
        <h2 id="units-title">{t('units.title')}</h2>
        {canManage && (
          <Link className="button" to={`/products/${productId}/labels`}>
            {t('units.printLabels')}
          </Link>
        )}
      </div>
      {failure !== undefined && (
        <p role="alert" className="form-error">
          {failure instanceof ApiError && failure.code === 'ALREADY_EXISTS'
            ? t('units.barcodeTaken')
            : (fieldIssue(failure, 'barcode')?.message ?? errorMessage(t, failure))}
        </p>
      )}
      <QueryState query={units}>
        {(list) => {
          const base = list.find((unit) => unit.factor === 1);
          return list.length === 0 ? (
            <p className="muted">{t('units.none')}</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th scope="col">{t('units.unit')}</th>
                  <th scope="col">{t('units.contains')}</th>
                  <th scope="col">{t('units.sellable')}</th>
                  <th scope="col">{t('units.purchasable')}</th>
                  <th scope="col">{t('admin.active')}</th>
                  <th scope="col">{t('units.barcodes')}</th>
                </tr>
              </thead>
              <tbody>
                {list.map((unit) => (
                  <UnitRow
                    key={unit.id}
                    unit={unit}
                    baseName={base ? unitName(base, i18n.language) : ''}
                    canManage={canManage}
                    changes={changes}
                  />
                ))}
              </tbody>
            </table>
          );
        }}
      </QueryState>
      {canManage && units.data && <AddUnitForm productId={productId} first={units.data.length === 0} />}
    </section>
  );
}

function UnitRow({
  unit,
  baseName,
  canManage,
  changes,
}: {
  unit: ProductUnit;
  baseName: string;
  canManage: boolean;
  changes: ReturnType<typeof useUnitChanges>;
}) {
  const { t, i18n } = useTranslation();
  const [barcode, setBarcode] = useState('');
  const [problem, setProblem] = useState<string>();
  const name = unitName(unit, i18n.language);
  const flag = (value: boolean) => (value ? t('common.yes') : t('common.no'));
  const toggle = (field: 'isSellable' | 'isPurchasable' | 'isActive') =>
    changes.update.mutate({ unitId: unit.id, [field]: !unit[field] });
  const isBase = unit.factor === 1;
  return (
    <tr>
      <th scope="row">{name}</th>
      <td>{isBase ? t('units.baseUnit') : t('units.factor', { count: unit.factor, base: baseName })}</td>
      {(['isSellable', 'isPurchasable', 'isActive'] as const).map((field) => (
        <td key={field}>
          {canManage && !(isBase && field === 'isActive') ? (
            <label>
              <input
                type="checkbox"
                checked={unit[field]}
                onChange={() => toggle(field)}
                aria-label={t(`units.toggle.${field}`, { unit: name })}
              />{' '}
              {flag(unit[field])}
            </label>
          ) : (
            flag(unit[field])
          )}
        </td>
      ))}
      <td>
        <ul className="barcodes">
          {unit.barcodes.map((code) => (
            <li key={code.id}>
              <code>{code.barcode}</code>
              {code.source === 'internal' && <span className="muted"> ({t('units.internal')})</span>}
              {canManage && (
                <button
                  type="button"
                  className="link"
                  aria-label={t('units.removeBarcode', { barcode: code.barcode })}
                  onClick={() => changes.removeBarcode.mutate({ unitId: unit.id, barcodeId: code.id })}
                >
                  {t('units.remove')}
                </button>
              )}
            </li>
          ))}
        </ul>
        {canManage && (
          <form
            className="inline-form"
            onSubmit={(event) => {
              event.preventDefault();
              const code = barcode.trim();
              const found = barcodeProblem(code);
              setProblem(found);
              if (found) return;
              changes.addBarcode.mutate(
                { unitId: unit.id, body: { barcode: code } },
                { onSuccess: () => setBarcode('') },
              );
            }}
          >
            <input
              aria-label={t('units.barcodeFor', { unit: name })}
              aria-invalid={problem ? true : undefined}
              placeholder={t('units.scan')}
              value={barcode}
              onChange={(event) => setBarcode(event.target.value)}
            />
            <button type="submit">{t('units.add')}</button>
            <button
              type="button"
              onClick={() => changes.addBarcode.mutate({ unitId: unit.id, body: { generate: true } })}
              aria-label={t('units.generateFor', { unit: name })}
            >
              {t('units.generate')}
            </button>
            {problem && <p className="field-error">{problem}</p>}
          </form>
        )}
      </td>
    </tr>
  );
}

type UnitForm = { nameEn: string; nameAm: string; factor: string; isSellable: boolean; isPurchasable: boolean };

function AddUnitForm({ productId, first }: { productId: string; first: boolean }) {
  const { t } = useTranslation();
  const { create } = useUnitChanges(productId);
  const empty: UnitForm = { nameEn: '', nameAm: '', factor: first ? '1' : '', isSellable: true, isPurchasable: true };
  const { register, handleSubmit, formState, reset } = useForm<UnitForm>({ values: empty });
  const factorTaken = create.error instanceof ApiError && create.error.code === 'ALREADY_EXISTS';
  const onSubmit = handleSubmit((form) =>
    create.mutate(
      {
        nameEn: form.nameEn.trim(),
        nameAm: form.nameAm.trim() || null,
        factor: Number(form.factor),
        isSellable: form.isSellable,
        isPurchasable: form.isPurchasable,
      },
      { onSuccess: () => reset(empty) },
    ),
  );
  return (
    <form className="panel" onSubmit={onSubmit} noValidate aria-labelledby="add-unit-title">
      <h3 id="add-unit-title">{first ? t('units.addBase') : t('units.addPack')}</h3>
      {first && <p className="field-hint">{t('units.baseHint')}</p>}
      {create.error && !factorTaken && !fieldIssue(create.error, 'factor') && (
        <p role="alert" className="form-error">
          {errorMessage(t, create.error)}
        </p>
      )}
      <FormField
        label={t('units.nameEn')}
        lang="en"
        error={formState.errors.nameEn && t('errors.required')}
        {...register('nameEn', { validate: (value) => value.trim() !== '' })}
      />
      <FormField label={t('units.nameAm')} lang="am" {...register('nameAm')} />
      {first ? (
        <input type="hidden" {...register('factor')} />
      ) : (
        <FormField
          label={t('units.factorLabel')}
          hint={t('units.factorHint')}
          inputMode="numeric"
          error={
            formState.errors.factor
              ? t('units.factorHint')
              : factorTaken
                ? t('units.factorTaken')
                : fieldIssue(create.error, 'factor')?.message
          }
          {...register('factor', {
            validate: (value) => /^\d+$/.test(value) && Number(value) >= 2 && Number(value) <= MAX_QUANTITY,
          })}
        />
      )}
      <div className="field">
        <label>
          <input type="checkbox" {...register('isSellable')} /> {t('units.sellable')}
        </label>
        <label>
          <input type="checkbox" {...register('isPurchasable')} /> {t('units.purchasable')}
        </label>
      </div>
      <button type="submit" className="primary" disabled={create.isPending}>
        {first ? t('units.addBase') : t('units.addPack')}
      </button>
    </form>
  );
}
