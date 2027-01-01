import { formatExpiry } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { Button, Checkbox, Input, PageContainer, PageHeader, Textarea } from '../../components/ui/index.js';
import {
  fieldHint,
  fieldLabel,
  fieldset,
  fieldStack,
  formActions,
  formAlert,
  legend,
} from '../../components/ui/styles.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { ProductPicker, type PickedProduct } from '../catalogue/index.js';
import { useBatches, useCreateRecall } from './queries.js';

/**
 * `/recalls/new` (#64, Phase 1 §5.5): choose the product, tick its batch numbers, give the recall's reference. A
 * number ticked recalls every batch of it (each expiry) and moves the branch's stock of them to Quarantine, at once.
 */
export function RecallFormPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const create = useCreateRecall();
  const [product, setProduct] = useState<PickedProduct | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  const [reference, setReference] = useState('');
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const batches = useBatches({ search: product?.internalCode ?? '', pageSize: 200 }, product !== null);
  const own = (batches.data?.batches ?? []).filter((batch) => batch.product.id === product?.id);
  const numbers = [...new Set(own.map((batch) => batch.batchNo))];
  const ready = product !== null && chosen.length > 0 && reference.trim() !== '' && reason.trim() !== '' && confirmed;

  const submit = async () => {
    if (!product || !ready) return;
    const recall = await create.mutateAsync({
      productId: product.id,
      batchNos: chosen,
      reference: reference.trim(),
      reason: reason.trim(),
    });
    await navigate(`/recalls/${recall.id}`);
  };

  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{ to: '/recalls', label: t('recalls.backToList') }}
          title={<span id="page-title">{t('recalls.addTitle')}</span>}
        />
        <form
          noValidate
          className="flex max-w-3xl flex-col gap-6"
          onSubmit={(event) => {
            event.preventDefault();
            void submit().catch(() => undefined);
          }}
        >
          {create.error && (
            <p role="alert" className={`${formAlert} mb-0`}>
              {fieldIssue(create.error, 'batchNos')?.message ?? errorMessage(t, create.error)}
            </p>
          )}
          {product ? (
            <p className="m-0 flex flex-wrap items-center gap-2 text-body">
              <span>
                {t('recalls.product')}: <strong>{`${product.brandName} (${product.internalCode})`}</strong>
              </span>
              <Button
                variant="quiet"
                onClick={() => {
                  setProduct(null);
                  setChosen([]);
                }}
              >
                {t('recalls.otherProduct')}
              </Button>
            </p>
          ) : (
            <ProductPicker onPick={(picked) => setProduct(picked)} />
          )}
          {product && (
            <fieldset className={fieldset}>
              <legend className={legend}>{t('recalls.chooseBatches')}</legend>
              {batches.isPending ? (
                '…'
              ) : numbers.length === 0 ? (
                <p className={fieldHint}>{t('recalls.noBatches')}</p>
              ) : (
                <div className="flex flex-col gap-1">
                  {numbers.map((batchNo) => {
                    const expiries = own
                      .filter((batch) => batch.batchNo === batchNo)
                      .map((batch) => formatExpiry({ date: batch.expiryDate, precision: batch.expiryPrecision }));
                    const onHand = own.filter((b) => b.batchNo === batchNo).reduce((sum, b) => sum + b.onHand, 0);
                    return (
                      <Checkbox
                        key={batchNo}
                        checked={chosen.includes(batchNo)}
                        onChange={(event) =>
                          setChosen((current) =>
                            event.target.checked ? [...current, batchNo] : current.filter((n) => n !== batchNo),
                          )
                        }
                        label={`${batchNo} · ${expiries.join(', ')} · ${t('recalls.onHand', { count: onHand })}`}
                      />
                    );
                  })}
                </div>
              )}
            </fieldset>
          )}
          <div className="flex flex-col gap-4 rounded-lg border border-border bg-surface p-4 shadow-card sm:p-6">
            <div className={fieldStack}>
              <label htmlFor="recall-reference" className={fieldLabel}>
                {t('recalls.reference')}
              </label>
              <Input
                id="recall-reference"
                maxLength={100}
                value={reference}
                onChange={(event) => setReference(event.target.value)}
              />
            </div>
            <div className={fieldStack}>
              <label htmlFor="recall-reason" className={fieldLabel}>
                {t('recalls.reason')}
              </label>
              <Textarea
                id="recall-reason"
                rows={2}
                maxLength={500}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            <Checkbox
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
              label={t('recalls.confirm')}
            />
          </div>
          <div className={`${formActions} mt-0`}>
            <Button type="submit" variant="primary" disabled={!ready || create.isPending}>
              {t('recalls.submit')}
            </Button>
          </div>
        </form>
      </section>
    </PageContainer>
  );
}
