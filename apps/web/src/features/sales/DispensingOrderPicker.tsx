import type { DispensingOrderSummary } from '@pms/shared';
import type { Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { SearchPicker } from '../../components/SearchPicker.js';
import { salesApi } from './api.js';
import { salesKeys } from './queries.js';

/**
 * A dispensing order the cash desk may take payment for (#113): verified, or open with no prescription; found by its
 * number (typed or scanned from the slip), the prescription's, the note or who prepared it.
 */
export function DispensingOrderPicker({
  label,
  onPick,
  inputRef,
}: {
  label: string;
  onPick: (order: DispensingOrderSummary) => void;
  inputRef?: Ref<HTMLInputElement>;
}) {
  const { t } = useTranslation();
  return (
    <SearchPicker<DispensingOrderSummary>
      label={label}
      value={null}
      onChange={(order) => {
        if (order) onPick(order);
      }}
      queryKey={[...salesKeys.orders(), 'payable']}
      search={async (search, limit, signal) =>
        (await salesApi.orders({ search: search || undefined, payable: true, pageSize: limit }, signal)).orders
      }
      itemKey={(order) => order.id}
      itemLabel={(order) =>
        [order.number, order.patient?.fullName ?? order.prescription?.number].filter(Boolean).join(' — ')
      }
      itemDetail={(order) =>
        [t('orders.lineCount', { count: order.lineCount }), order.preparedBy.name, order.note || null]
          .filter(Boolean)
          .join(', ')
      }
      hint={t('orders.pickHint')}
      inputRef={inputRef}
    />
  );
}
