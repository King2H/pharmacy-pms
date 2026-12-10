import { formatExpiry } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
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
    <section aria-labelledby="page-title">
      <p>
        <Link to="/recalls">{t('recalls.backToList')}</Link>
      </p>
      <h1 id="page-title">{t('recalls.addTitle')}</h1>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit().catch(() => undefined);
        }}
      >
        {create.error && (
          <p role="alert" className="form-error">
            {fieldIssue(create.error, 'batchNos')?.message ?? errorMessage(t, create.error)}
          </p>
        )}
        {product ? (
          <p>
            {t('recalls.product')}: <strong>{`${product.brandName} (${product.internalCode})`}</strong>{' '}
            <button
              type="button"
              onClick={() => {
                setProduct(null);
                setChosen([]);
              }}
            >
              {t('recalls.otherProduct')}
            </button>
          </p>
        ) : (
          <ProductPicker onPick={(picked) => setProduct(picked)} />
        )}
        {product && (
          <fieldset>
            <legend>{t('recalls.chooseBatches')}</legend>
            {batches.isPending ? (
              '…'
            ) : numbers.length === 0 ? (
              <p className="muted">{t('recalls.noBatches')}</p>
            ) : (
              numbers.map((batchNo) => {
                const expiries = own
                  .filter((batch) => batch.batchNo === batchNo)
                  .map((batch) => formatExpiry({ date: batch.expiryDate, precision: batch.expiryPrecision }));
                const onHand = own.filter((b) => b.batchNo === batchNo).reduce((sum, b) => sum + b.onHand, 0);
                return (
                  <div className="field" key={batchNo}>
                    <label>
                      <input
                        type="checkbox"
                        checked={chosen.includes(batchNo)}
                        onChange={(event) =>
                          setChosen((current) =>
                            event.target.checked ? [...current, batchNo] : current.filter((n) => n !== batchNo),
                          )
                        }
                      />{' '}
                      {batchNo} · {expiries.join(', ')} · {t('recalls.onHand', { count: onHand })}
                    </label>
                  </div>
                );
              })
            )}
          </fieldset>
        )}
        <div className="field">
          <label htmlFor="recall-reference">{t('recalls.reference')}</label>
          <input
            id="recall-reference"
            maxLength={100}
            value={reference}
            onChange={(event) => setReference(event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="recall-reason">{t('recalls.reason')}</label>
          <textarea
            id="recall-reason"
            rows={2}
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
        <div className="field">
          <label>
            <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />{' '}
            {t('recalls.confirm')}
          </label>
        </div>
        <p>
          <button type="submit" className="primary" disabled={!ready || create.isPending}>
            {t('recalls.submit')}
          </button>
        </p>
      </form>
    </section>
  );
}
