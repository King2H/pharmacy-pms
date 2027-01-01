import { MAX_QUANTITY, barcodeProblem, type ProductUnit } from '@pms/shared';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import { Button, ButtonLink, Checkbox, EmptyState, Input, Table, Td, Th } from '../../components/ui/index.js';
import { fieldError, fieldHint, formAlert, formPanel, linkButton } from '../../components/ui/styles.js';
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
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id="units-title" className="m-0 text-section font-semibold text-text">
          {t('units.title')}
        </h2>
        {canManage && <ButtonLink to={`/products/${productId}/labels`}>{t('units.printLabels')}</ButtonLink>}
      </div>
      {failure !== undefined && (
        <p role="alert" className={formAlert}>
          {failure instanceof ApiError && failure.code === 'ALREADY_EXISTS'
            ? t('units.barcodeTaken')
            : (fieldIssue(failure, 'barcode')?.message ?? errorMessage(t, failure))}
        </p>
      )}
      <QueryState query={units}>
        {(list) => {
          const base = list.find((unit) => unit.factor === 1);
          return list.length === 0 ? (
            <EmptyState message={t('units.none')} />
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>{t('units.unit')}</Th>
                  <Th>{t('units.contains')}</Th>
                  <Th>{t('units.sellable')}</Th>
                  <Th>{t('units.purchasable')}</Th>
                  <Th>{t('admin.active')}</Th>
                  <Th>{t('units.barcodes')}</Th>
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
            </Table>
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
      <Th scope="row">{name}</Th>
      <Td>{isBase ? t('units.baseUnit') : t('units.factor', { count: unit.factor, base: baseName })}</Td>
      {(['isSellable', 'isPurchasable', 'isActive'] as const).map((field) => (
        <Td key={field}>
          {canManage && !(isBase && field === 'isActive') ? (
            <Checkbox
              label={flag(unit[field])}
              checked={unit[field]}
              onChange={() => toggle(field)}
              aria-label={t(`units.toggle.${field}`, { unit: name })}
            />
          ) : (
            flag(unit[field])
          )}
        </Td>
      ))}
      <Td>
        <ul className="m-0 flex list-none flex-col gap-1 p-0">
          {unit.barcodes.map((code) => (
            <li key={code.id} className="flex flex-wrap items-center gap-2">
              <code>{code.barcode}</code>
              {code.source === 'internal' && <span className="text-text-muted">({t('units.internal')})</span>}
              {canManage && (
                <button
                  type="button"
                  className={linkButton}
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
            className="mt-2 flex flex-wrap items-center gap-2"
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
            <div className="w-44">
              <Input
                aria-label={t('units.barcodeFor', { unit: name })}
                aria-invalid={problem ? true : undefined}
                placeholder={t('units.scan')}
                value={barcode}
                onChange={(event) => setBarcode(event.target.value)}
              />
            </div>
            <Button type="submit">{t('units.add')}</Button>
            <Button
              onClick={() => changes.addBarcode.mutate({ unitId: unit.id, body: { generate: true } })}
              aria-label={t('units.generateFor', { unit: name })}
            >
              {t('units.generate')}
            </Button>
            {problem && <p className={`${fieldError} basis-full`}>{problem}</p>}
          </form>
        )}
      </Td>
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
    <form
      className={`${formPanel} flex max-w-xl flex-col gap-4`}
      onSubmit={onSubmit}
      noValidate
      aria-labelledby="add-unit-title"
    >
      <div className="flex flex-col gap-1">
        <h3 id="add-unit-title" className="m-0 text-body font-semibold text-text">
          {first ? t('units.addBase') : t('units.addPack')}
        </h3>
        {first && <p className={fieldHint}>{t('units.baseHint')}</p>}
      </div>
      {create.error && !factorTaken && !fieldIssue(create.error, 'factor') && (
        <p role="alert" className={`${formAlert} mb-0`}>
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
      <div className="flex flex-wrap gap-x-6">
        <Checkbox label={t('units.sellable')} {...register('isSellable')} />
        <Checkbox label={t('units.purchasable')} {...register('isPurchasable')} />
      </div>
      <div>
        <Button type="submit" variant="primary" disabled={create.isPending}>
          {first ? t('units.addBase') : t('units.addPack')}
        </Button>
      </div>
    </form>
  );
}
