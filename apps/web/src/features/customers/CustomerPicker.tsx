import type { Customer } from '@pms/shared';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCustomers } from './queries.js';

/** Results follow the typing after this pause. */
const TYPING_PAUSE_MS = 250;
const PAGE = 10;

/**
 * Find an active credit customer by part of their name, code, TIN or phone (#93): a search box that asks the server,
 * never a list of every customer. Enter takes the only one found.
 */
export function CustomerPicker({ label, onPick }: { label: string; onPick: (customer: Customer) => void }) {
  const { t } = useTranslation();
  const id = useId();
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const found = useCustomers({ search, status: 'active', pageSize: PAGE });
  const customers = search.length >= 2 ? (found.data?.customers ?? []) : [];
  const more = (found.data?.total ?? 0) - customers.length;

  const type = (value: string) => {
    setTyped(value);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setSearch(value.trim()), TYPING_PAUSE_MS);
  };
  const pick = (customer: Customer) => {
    onPick(customer);
    setTyped('');
    setSearch('');
  };
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="search"
        autoComplete="off"
        value={typed}
        placeholder={t('customerPicker.hint')}
        onChange={(event) => type(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          if (customers.length === 1 && search === typed.trim()) pick(customers[0]!);
        }}
      />
      {search.length >= 2 &&
        !found.isPending &&
        (customers.length === 0 ? (
          <p className="muted">{t('customerPicker.none')}</p>
        ) : (
          <ul aria-label={t('customerPicker.results')} className="pick-list">
            {customers.map((customer) => (
              <li key={customer.id}>
                <button type="button" onClick={() => pick(customer)}>
                  {customer.name} <span className="muted">{customer.code}</span>
                </button>
              </li>
            ))}
            {more > 0 && <li className="muted">{t('customerPicker.more', { count: more })}</li>}
          </ul>
        ))}
    </div>
  );
}
