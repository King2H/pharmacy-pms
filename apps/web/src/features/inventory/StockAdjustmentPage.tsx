import { formatExpiry, Money, type StockAdjustment } from '@pms/shared';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';
import { DateText } from '../../components/DateText.js';
import { QueryState } from '../../components/QueryState.js';
import { DetailList, PageContainer, PageHeader, Table, Td, Th } from '../../components/ui/index.js';
import { localName, unitName } from '../catalogue/index.js';
import { useStockAdjustment } from './queries.js';

/** One posted stock adjustment (#65): what moved, why, who did it and who approved it. */
export function StockAdjustmentPage() {
  const { id = '' } = useParams();
  const adjustment = useStockAdjustment(id);
  return <QueryState query={adjustment}>{(a) => <AdjustmentView adjustment={a} />}</QueryState>;
}

function AdjustmentView({ adjustment }: { adjustment: StockAdjustment }) {
  const { t, i18n } = useTranslation();
  const language = i18n.language === 'am' ? 'am' : 'en';
  const money = (value: string | null) => (value === null ? '—' : Money.of(value).format(language));
  const none = t('common.none');
  return (
    <PageContainer>
      <section aria-labelledby="page-title">
        <PageHeader
          back={{ to: '/stock-adjustments', label: t('adjustments.backToList') }}
          title={<span id="page-title">{t('adjustments.adjustmentTitle', { number: adjustment.number })}</span>}
        />
        <DetailList
          items={[
            { label: t('adjustments.reason'), value: t(`adjustments.reasons.${adjustment.reason}`) },
            { label: t('adjustments.note'), value: adjustment.note },
            { label: t('adjustments.date'), value: <DateText value={adjustment.businessDate} /> },
            { label: t('adjustments.createdBy'), value: adjustment.createdBy ?? none },
            {
              label: t('adjustments.approvedBy'),
              value: adjustment.approvedBy
                ? t('adjustments.approvedWith', { name: adjustment.approvedBy, reason: adjustment.approvalReason })
                : t('adjustments.withinLimit'),
            },
            adjustment.value !== null && { label: t('adjustments.value'), value: money(adjustment.value) },
          ]}
        />
        <Table caption={t('adjustments.linesTitle')}>
          <thead>
            <tr>
              <Th>{t('adjustments.product')}</Th>
              <Th>{t('adjustments.lot')}</Th>
              <Th>{t('adjustments.location')}</Th>
              <Th numeric>{t('adjustments.quantity')}</Th>
              <Th numeric>{t('adjustments.baseUnits')}</Th>
              {adjustment.value !== null && <Th numeric>{t('adjustments.value')}</Th>}
            </tr>
          </thead>
          <tbody>
            {adjustment.lines.map((line) => (
              <tr key={line.lineNo}>
                <Td>
                  {line.product.brandName} ({line.product.internalCode})
                </Td>
                <Td>
                  {line.lot.batchNo} ·{' '}
                  {formatExpiry({ date: line.lot.expiryDate, precision: line.lot.expiryPrecision })}
                  {line.lot.source === 'found' && ` · ${t('adjustments.newLot')}`}
                </Td>
                <Td>{localName(line.location, language)}</Td>
                <Td numeric>
                  {line.quantity > 0 ? `+${line.quantity}` : line.quantity} {unitName(line.unit, language)}
                </Td>
                <Td numeric>{line.baseQuantity > 0 ? `+${line.baseQuantity}` : line.baseQuantity}</Td>
                {adjustment.value !== null && <Td numeric>{money(line.value)}</Td>}
              </tr>
            ))}
          </tbody>
        </Table>
      </section>
    </PageContainer>
  );
}
