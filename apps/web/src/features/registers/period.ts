import { useSearchParams } from 'react-router';

/**
 * A register's filters, kept in the address so a register can be bookmarked and Back returns to it: each is a
 * search parameter, absent when not chosen (the API then reads its default: this month to today).
 */
export function useRegisterFilters<K extends string>(keys: readonly K[]) {
  const [params, setParams] = useSearchParams();
  const values = Object.fromEntries(keys.map((key) => [key, params.get(key) ?? undefined])) as Record<
    K,
    string | undefined
  >;
  const set = (changes: Partial<Record<K | 'page', string | null>>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(changes) as [string, string | null | undefined][]) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        if (!('page' in changes)) next.delete('page');
        return next;
      },
      { replace: true },
    );
  const page = Number(params.get('page') ?? '1') || 1;
  return { values, set, page };
}
