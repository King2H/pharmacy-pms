import type { DispensingOrder } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { unitName } from '../catalogue/index.js';
import { AllergyCheckFields, allergyCheckOf, emptyAllergyCheck } from '../patients/index.js';
import { usePrescription } from '../prescriptions/index.js';
import { DispensingPanel } from './DispensingPanel.js';
import { OrderStatusBadge } from './DispensingOrdersPage.js';
import { canPrintLabels } from './DispensingLabelsPage.js';
import { useCancelOrder, useDispensingOrder, useVerifyOrder } from './queries.js';
import {
  Badge,
  Button,
  ButtonLink,
  DetailList,
  Input,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Textarea,
  Th,
} from '../../components/ui/index.js';
import { fieldLabel, fieldStack, formAlert, formPanel, textLink } from '../../components/ui/styles.js';

/**
 * `/dispensing-orders/:id`: one dispensing order (#113). The pharmacist checks it against the prescription (the
 * patient's allergies first, what is left on each item) and verifies it, signed in, with an optional counselling note;
 * the cash desk takes payment for it at the counter. It can be cancelled, with a reason, until it is paid.
 */
export function DispensingOrderPage() {
  const { id } = useParams();
  const order = useDispensingOrder(id);
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <QueryState query={order}>{(loaded) => <OrderDetail order={loaded} />}</QueryState>
      </section>
    </PageContainer>
  );
}

function OrderDetail({ order }: { order: DispensingOrder }) {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const verify = useVerifyOrder();
  const cancel = useCancelOrder();
  const [counselling, setCounselling] = useState('');
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [allergy, setAllergy] = useState(emptyAllergyCheck);
  const [checked, setChecked] = useState(false);
  const sees = order.patient !== null;
  const prescription = usePrescription(sees ? order.prescription?.id : undefined);

  const verifyWith = order.controlled ? 'rx.controlled' : 'rx.dispense';
  const canVerify = order.status === 'open' && order.prescription !== null && permissions.includes(verifyWith);
  const payable = order.status === 'verified' || (order.status === 'open' && order.prescription === null);
  const canPay = payable && permissions.includes('pos.sell');
  const canCancel = order.status === 'open' || order.status === 'verified';
  const labels =
    order.prescription !== null &&
    (order.status === 'verified' || order.status === 'paid') &&
    canPrintLabels(permissions);
  const record = prescription.data?.patient.allergyRecord;
  const products = order.lines.map((line) => ({
    productId: line.product.id,
    brandName: line.product.brandName,
    genericId: line.product.genericId,
  }));
  const allergyCheck = record ? allergyCheckOf(record, products, allergy) : null;
  const given = (itemId: string) =>
    order.lines.reduce((sum, line) => (line.prescriptionItem?.id === itemId ? sum + line.baseQuantity : sum), 0);

  return (
    <>
      <PageHeader
        title={
          <span id="page-title">
            {t('orders.orderTitle', { number: order.number })} <OrderStatusBadge status={order.status} />
          </span>
        }
        back={{ to: '/dispensing-orders', label: t('orders.back') }}
      />
      <DetailList
        items={[
          {
            label: t('orders.preparedBy'),
            value: (
              <>
                {order.preparedBy.name}, <DateText value={order.preparedAt} dateTime />
              </>
            ),
          },
          order.note ? { label: t('orders.note'), value: order.note } : null,
          {
            label: t('orders.prescription'),
            value: order.prescription ? (
              <>
                {order.prescription.number}
                {order.prescription.serialNumber ? ` — ${order.prescription.serialNumber}` : ''}
              </>
            ) : (
              t('orders.noPrescription')
            ),
          },
          order.verifiedBy
            ? {
                label: t('orders.verifiedBy'),
                value: (
                  <>
                    {order.verifiedBy.name}
                    {order.verifiedAt && (
                      <>
                        , <DateText value={order.verifiedAt} dateTime />
                      </>
                    )}
                  </>
                ),
              }
            : null,
          order.counsellingNote ? { label: t('orders.counselling'), value: order.counsellingNote } : null,
          order.sale
            ? {
                label: t('orders.sale'),
                value: (
                  <Link to={`/sales/${order.sale.id}/receipt`} className={textLink}>
                    {order.sale.number}
                  </Link>
                ),
              }
            : null,
          order.cancelled
            ? {
                label: t('orders.cancelledBy'),
                value: (
                  <>
                    {order.cancelled.by.name}, <DateText value={order.cancelled.at} dateTime />:{' '}
                    {order.cancelled.reason}
                  </>
                ),
              }
            : null,
        ]}
      />

      {order.prescription && sees && (
        <QueryState query={prescription}>
          {(loaded) => <DispensingPanel prescription={loaded} onSale={given} />}
        </QueryState>
      )}

      <Table label={t('orders.lines')}>
        <thead>
          <tr>
            <Th>#</Th>
            <Th>{t('counter.product')}</Th>
            <Th>{t('counter.unit')}</Th>
            <Th>{t('counter.quantity')}</Th>
            <Th>{t('orders.item')}</Th>
          </tr>
        </thead>
        <tbody>
          {order.lines.map((line) => (
            <tr key={line.lineNo}>
              <Td>{line.lineNo}</Td>
              <Th scope="row">
                {line.product.brandName}{' '}
                {line.product.productClass !== 'otc' && (
                  <Badge tone="danger">{t(`counter.classes.${line.product.productClass}`)}</Badge>
                )}
              </Th>
              <Td>{unitName(line.unit, i18n.language)}</Td>
              <Td>{line.quantity}</Td>
              <Td>{line.prescriptionItem ? line.prescriptionItem.lineNo : '—'}</Td>
            </tr>
          ))}
        </tbody>
      </Table>

      {canVerify && (
        <form
          className={`${formPanel} flex max-w-3xl flex-col gap-4`}
          aria-labelledby="verify-title"
          onSubmit={(event) => {
            event.preventDefault();
            setChecked(true);
            if (!allergyCheck?.complete) return;
            verify.mutate(
              { id: order.id, counsellingNote: counselling.trim(), allergyCheck: allergyCheck.input },
              // The record may have changed meanwhile: it is read again, and the pharmacist confirms it again.
              { onError: () => void prescription.refetch() },
            );
          }}
        >
          <h2 id="verify-title" className="m-0 text-section font-semibold text-text">
            {t('orders.verifyTitle')}
          </h2>
          <p className="m-0 text-body text-text-muted">
            {t(order.controlled ? 'orders.verifyControlled' : 'orders.verifyExplain')}
          </p>
          {record && prescription.data ? (
            <AllergyCheckFields
              record={record}
              patientId={prescription.data.patient.id}
              products={products}
              value={allergy}
              onChange={setAllergy}
              checked={checked}
            />
          ) : (
            !sees && (
              <p role="alert" className={`${formAlert} mb-0`}>
                {t('allergyCheck.needsPatients')}
              </p>
            )
          )}
          <div className={fieldStack}>
            <label htmlFor="order-counselling" className={fieldLabel}>
              {t('orders.counselling')}
            </label>
            <Textarea
              id="order-counselling"
              maxLength={500}
              rows={2}
              value={counselling}
              placeholder={t('orders.counsellingHint')}
              onChange={(event) => setCounselling(event.target.value)}
            />
          </div>
          {verify.error && (
            <p role="alert" className={`${formAlert} mb-0`}>
              {errorMessage(t, verify.error)}
            </p>
          )}
          <div>
            <Button type="submit" variant="primary" disabled={verify.isPending}>
              {t('orders.verify')}
            </Button>
          </div>
        </form>
      )}
      {order.status === 'open' && order.prescription !== null && !canVerify && (
        <p role="note" className="mt-0 mb-4 text-body text-text-muted">
          {t('orders.awaitingVerification')}
        </p>
      )}

      <div className="mb-6 flex flex-wrap items-center gap-3">
        {canPay && (
          <ButtonLink variant="primary" to={`/counter?order=${order.id}`}>
            {t('orders.takePayment')}
          </ButtonLink>
        )}
        {labels && (
          <Link to={`/dispensing-orders/${order.id}/labels`} className={textLink}>
            {t('orders.labels')}
          </Link>
        )}
        {canCancel && !cancelling && <Button onClick={() => setCancelling(true)}>{t('orders.cancel')}</Button>}
      </div>
      {canCancel && cancelling && (
        <form
          className={`${formPanel} flex max-w-2xl flex-col gap-4`}
          aria-labelledby="cancel-title"
          onSubmit={(event) => {
            event.preventDefault();
            if (reason.trim().length < 3) return;
            cancel.mutate({ id: order.id, reason: reason.trim() }, { onSuccess: () => setCancelling(false) });
          }}
        >
          <h2 id="cancel-title" className="m-0 text-section font-semibold text-text">
            {t('orders.cancelTitle')}
          </h2>
          <div className={fieldStack}>
            <label htmlFor="order-cancel-reason" className={fieldLabel}>
              {t('orders.reason')}
            </label>
            <Input
              id="order-cancel-reason"
              autoFocus
              maxLength={200}
              value={reason}
              aria-invalid={reason.trim().length > 0 && reason.trim().length < 3}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>
          {cancel.error && (
            <p role="alert" className={`${formAlert} mb-0`}>
              {errorMessage(t, cancel.error)}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="danger" disabled={cancel.isPending || reason.trim().length < 3}>
              {t('orders.confirmCancel')}
            </Button>
            <Button onClick={() => setCancelling(false)}>{t('orders.keep')}</Button>
          </div>
        </form>
      )}
    </>
  );
}
