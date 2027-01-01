import { AMOUNT_PATTERN, type CashMovementKind, type Shift } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { FormField } from '../../components/FormField.js';
import { QueryState } from '../../components/QueryState.js';
import { SelectField } from '../../components/SelectField.js';
import { errorMessage, fieldIssue } from '../../lib/errors.js';
import { CloseShiftForm } from './CloseShiftForm.js';
import { useCurrentShift, useDrawers, useMoveCash, useOpenShift } from './queries.js';
import { ShiftDetails } from './ShiftDetails.js';
import { Button, PageContainer, PageHeader } from '../../components/ui/index.js';
import { formAlert, formPanel } from '../../components/ui/styles.js';

const isAmount = (value: string) => AMOUNT_PATTERN.test(value.trim()) && !value.trim().startsWith('-');

/**
 * `/shift`: the signed-in user's shift. Without one, open it on a drawer with a float; with one, pay cash in or out
 * and close it with a blind count. Nobody sells without an open shift.
 */
export function MyShiftPage() {
  const { t } = useTranslation();
  const current = useCurrentShift();
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader title={<span id="page-title">{t('shifts.myShift')}</span>} />
        <QueryState query={current}>
          {({ shift }) => (shift ? <OpenShiftView key={shift.id} shift={shift} /> : <OpenShiftForm />)}
        </QueryState>
      </section>
    </PageContainer>
  );
}

function OpenShiftForm() {
  const { t } = useTranslation();
  const drawers = useDrawers();
  const open = useOpenShift();
  const [drawerId, setDrawerId] = useState('');
  const [float, setFloat] = useState('0');
  const [checked, setChecked] = useState(false);
  const floatOk = isAmount(float);
  return (
    <QueryState query={drawers}>
      {({ drawers: list }) => {
        const active = list.filter((drawer) => drawer.isActive);
        if (active.length === 0) return <p className="m-0 text-body text-text">{t('shifts.noDrawers')}</p>;
        const chosen = drawerId || (active.length === 1 ? (active[0]?.id ?? '') : '');
        return (
          <form
            className={`${formPanel} flex max-w-2xl flex-col gap-4`}
            noValidate
            aria-labelledby="open-title"
            onSubmit={(event) => {
              event.preventDefault();
              setChecked(true);
              if (chosen && floatOk) open.mutate({ drawerId: chosen, openingFloat: float.trim() });
            }}
          >
            <h2 id="open-title" className="m-0 text-section font-semibold text-text">
              {t('shifts.openTitle')}
            </h2>
            <p className="m-0 text-body text-text">{t('shifts.noShift')}</p>
            {open.error && !fieldIssue(open.error, 'drawerId') && (
              <p role="alert" className={`${formAlert} mb-0`}>
                {errorMessage(t, open.error)}
              </p>
            )}
            <SelectField
              label={t('shifts.drawer')}
              value={chosen}
              error={
                (checked && !chosen ? t('errors.required') : undefined) ?? fieldIssue(open.error, 'drawerId')?.message
              }
              onChange={(event) => setDrawerId(event.target.value)}
            >
              <option value="">{t('products.choose')}</option>
              {active.map((drawer) => (
                <option key={drawer.id} value={drawer.id}>
                  {drawer.name}
                </option>
              ))}
            </SelectField>
            <FormField
              label={t('shifts.openingFloat')}
              hint={t('shifts.floatHint')}
              inputMode="decimal"
              autoComplete="off"
              value={float}
              error={checked && !floatOk ? t('shifts.floatHint') : undefined}
              onChange={(event) => setFloat(event.target.value)}
            />
            <div>
              <Button type="submit" variant="primary" disabled={open.isPending}>
                {t('shifts.open')}
              </Button>
            </div>
          </form>
        );
      }}
    </QueryState>
  );
}

function OpenShiftView({ shift }: { shift: Shift }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [closing, setClosing] = useState(false);
  return (
    <>
      <p className="mt-0 mb-4 text-section font-semibold text-text">{shift.number}</p>
      <ShiftDetails shift={shift} />
      {closing ? (
        <>
          <CloseShiftForm shift={shift} onClosed={(closed) => void navigate(`/shifts/${closed.id}`)} />
          <div>
            <Button onClick={() => setClosing(false)}>{t('common.cancel')}</Button>
          </div>
        </>
      ) : (
        <>
          <CashMovementForm shift={shift} />
          <div>
            <Button variant="primary" onClick={() => setClosing(true)}>
              {t('shifts.startClose')}
            </Button>
          </div>
        </>
      )}
    </>
  );
}

function CashMovementForm({ shift }: { shift: Shift }) {
  const { t } = useTranslation();
  const move = useMoveCash(shift.id);
  const [kind, setKind] = useState<CashMovementKind>('pay_in');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [checked, setChecked] = useState(false);
  const amountOk = isAmount(amount) && Number(amount) > 0;
  return (
    <form
      className={`${formPanel} flex max-w-2xl flex-col gap-4`}
      noValidate
      aria-labelledby="move-title"
      onSubmit={(event) => {
        event.preventDefault();
        setChecked(true);
        if (!amountOk || !reason.trim()) return;
        move.mutate(
          { kind, amount: amount.trim(), reason: reason.trim() },
          {
            onSuccess: () => {
              setAmount('');
              setReason('');
              setChecked(false);
            },
          },
        );
      }}
    >
      <h2 id="move-title" className="m-0 text-section font-semibold text-text">
        {t('shifts.moveTitle')}
      </h2>
      {move.error && (
        <p role="alert" className={`${formAlert} mb-0`}>
          {errorMessage(t, move.error)}
        </p>
      )}
      <SelectField
        label={t('shifts.kind')}
        value={kind}
        onChange={(event) => setKind(event.target.value as CashMovementKind)}
      >
        <option value="pay_in">{t('shifts.kinds.pay_in')}</option>
        <option value="pay_out">{t('shifts.kinds.pay_out')}</option>
      </SelectField>
      <FormField
        label={t('shifts.amount')}
        inputMode="decimal"
        autoComplete="off"
        value={amount}
        error={checked && !amountOk ? t('shifts.amountHint') : undefined}
        onChange={(event) => setAmount(event.target.value)}
      />
      <FormField
        label={t('shifts.reason')}
        autoComplete="off"
        maxLength={200}
        value={reason}
        error={checked && !reason.trim() ? t('errors.required') : undefined}
        onChange={(event) => setReason(event.target.value)}
      />
      <div>
        <Button type="submit" disabled={move.isPending}>
          {t('shifts.record')}
        </Button>
      </div>
    </form>
  );
}
