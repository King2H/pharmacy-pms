import { formatExpiry, type StockTransfer } from '@pms/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import {
  Button,
  ButtonLink,
  DetailList,
  Input,
  PageContainer,
  PageHeader,
  Table,
  Td,
  Th,
} from '../../components/ui/index.js';
import { fieldLabel, fieldStack, formAlert, formPanel } from '../../components/ui/styles.js';
import { ApiError } from '../../lib/api.js';
import { errorMessage } from '../../lib/errors.js';
import { useSignedIn } from '../auth/index.js';
import { localName, unitName } from '../catalogue/index.js';
import { useCancelStockTransfer, usePostStockTransfer, useStockTransfer } from './queries.js';

/** One stock transfer (#63): a draft to post or cancel, or the posted record. */
export function StockTransferPage() {
  const { id = '' } = useParams();
  const transfer = useStockTransfer(id);
  return <QueryState query={transfer}>{(tr) => <TransferView transfer={tr} />}</QueryState>;
}

function TransferView({ transfer }: { transfer: StockTransfer }) {
  const { t, i18n } = useTranslation();
  const { permissions } = useSignedIn();
  const language = i18n.language;
  const canManage = permissions.includes('inventory.adjust') && transfer.status === 'draft';
  const post = usePostStockTransfer(transfer.id);
  const cancel = useCancelStockTransfer(transfer.id);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const busy = post.isPending || cancel.isPending;
  const failure = [post, cancel].find((m) => m.error)?.error;
  // A post refused because the draft no longer holds says which line, and why.
  const issues = failure instanceof ApiError ? failure.issues : [];
  const none = t('common.none');
  const short = transfer.lines.some((line) => line.baseQuantity > line.available);
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{ to: '/stock-transfers', label: t('transfers.backToList') }}
          title={<span id="page-title">{t('transfers.transferTitle', { number: transfer.number })}</span>}
          actions={
            canManage && (
              <>
                <ButtonLink to={`/stock-transfers/${transfer.id}/edit`}>{t('transfers.edit')}</ButtonLink>
                {!cancelling && (
                  <Button disabled={busy} onClick={() => setCancelling(true)}>
                    {t('transfers.cancel')}
                  </Button>
                )}
              </>
            )
          }
        />
        {failure && (
          <div role="alert" className={formAlert}>
            <p className="m-0">{errorMessage(t, failure)}</p>
            {issues.length > 0 && (
              <ul className="mt-2 mb-0 pl-6">
                {issues.map((issue, index) => (
                  <li key={index}>
                    {typeof issue.path[2] === 'number' && `${t('transfers.lineNo', { line: issue.path[2] + 1 })}: `}
                    {t(`transfers.issues.${String(issue.path.at(-1))}`, { defaultValue: issue.message })}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {cancelling && (
          <form
            className={formPanel}
            onSubmit={(event) => {
              event.preventDefault();
              if (reason.trim()) cancel.mutate({ reason: reason.trim() }, { onSuccess: () => setCancelling(false) });
            }}
          >
            <div className={`${fieldStack} mb-4 max-w-xl`}>
              <label htmlFor="cancel-reason" className={fieldLabel}>
                {t('transfers.cancelReason')}
              </label>
              <Input
                id="cancel-reason"
                maxLength={500}
                value={reason}
                autoFocus
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="submit" variant="danger" disabled={!reason.trim() || busy}>
                {t('transfers.confirmCancel')}
              </Button>
              <Button onClick={() => setCancelling(false)}>{t('transfers.keep')}</Button>
            </div>
          </form>
        )}
        <DetailList
          items={[
            { label: t('transfers.status'), value: t(`transfers.statuses.${transfer.status}`) },
            {
              label: t('transfers.from'),
              value: `${localName(transfer.from, language)} (${t(`transfers.kinds.${transfer.from.kind}`)})`,
            },
            {
              label: t('transfers.to'),
              value: `${localName(transfer.to, language)} (${t(`transfers.kinds.${transfer.to.kind}`)})`,
            },
            {
              label: t('transfers.createdBy'),
              value: (
                <>
                  <DateText value={transfer.createdAt.slice(0, 10)} /> · {transfer.createdBy ?? none}
                </>
              ),
            },
            !!transfer.postedDate && {
              label: t('transfers.postedDate'),
              value: (
                <>
                  <DateText value={transfer.postedDate} /> · {transfer.postedBy}
                </>
              ),
            },
            { label: t('transfers.notes'), value: transfer.notes ?? none },
            !!transfer.cancelReason && { label: t('transfers.cancelReason'), value: transfer.cancelReason },
          ]}
        />

        <Table caption={t('transfers.linesTitle')}>
          <thead>
            <tr>
              <Th>{t('transfers.product')}</Th>
              <Th>{t('transfers.batch')}</Th>
              <Th>{t('transfers.expiry')}</Th>
              <Th numeric>{t('transfers.quantity')}</Th>
              <Th numeric>{t('transfers.baseQuantity')}</Th>
              {transfer.status === 'draft' && <Th numeric>{t('transfers.available')}</Th>}
            </tr>
          </thead>
          <tbody>
            {transfer.lines.map((line) => (
              <tr key={line.lineNo}>
                <Td>
                  {line.product.brandName} ({line.product.internalCode})
                </Td>
                <Td>
                  {line.lot.batchNo}
                  {line.lot.batchStatus !== 'ok' && ` · ${t(`stock.states.${line.lot.batchStatus}`)}`}
                </Td>
                <Td>{formatExpiry({ date: line.lot.expiryDate, precision: line.lot.expiryPrecision })}</Td>
                <Td numeric>
                  {line.quantity} {unitName(line.unit, language)}
                </Td>
                <Td numeric>{line.baseQuantity}</Td>
                {transfer.status === 'draft' && <Td numeric>{line.available}</Td>}
              </tr>
            ))}
          </tbody>
        </Table>

        {canManage && (
          <div className={formPanel}>
            {short && (
              <p role="status" className={formAlert}>
                {t('transfers.notEnough')}
              </p>
            )}
            <p className="mt-0 mb-4 text-body text-text-muted">{t('transfers.postNote')}</p>
            <Button variant="primary" disabled={busy} onClick={() => post.mutate()}>
              {t('transfers.post')}
            </Button>
          </div>
        )}
      </section>
    </PageContainer>
  );
}
