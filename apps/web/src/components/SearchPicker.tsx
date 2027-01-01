import { useQuery, type QueryKey } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import { control, fieldError, fieldHint, fieldLabel, fieldStack, focusRing } from './ui/styles.js';

/** Results follow the typing after this pause. */
const TYPING_PAUSE_MS = 250;
/** Results offered at once; one more is asked for, to tell whether there are more. */
const PAGE = 8;

export interface SearchPickerProps<T> {
  label: string;
  /** The chosen record, or null. */
  value: T | null;
  onChange: (value: T | null) => void;
  /** What the records are cached under; the search text and page size are added to it. */
  queryKey: QueryKey;
  /** The records matching the words typed (all of them when blank), best first, at most `limit`: the server searches. */
  search: (text: string, limit: number, signal: AbortSignal) => Promise<T[]>;
  itemKey: (item: T) => string;
  /** How a record reads in the box once chosen, and in the results. */
  itemLabel: (item: T) => string;
  /** Extra text after the label in the results (a code, a status). */
  itemDetail?: (item: T) => ReactNode;
  hint?: string;
  error?: string;
  /** Offer to clear the choice (a filter's "all", an optional field). */
  clearable?: boolean;
  disabled?: boolean;
  /** Required fields are marked for screen readers. */
  required?: boolean;
  /** The text box, for a form that focuses it (react-hook-form after a failed check). */
  inputRef?: Ref<HTMLInputElement>;
  onBlur?: () => void;
}

/**
 * Pick a record by typing part of its name or code (#96). The server searches and answers one page, so it keeps working
 * however large the table grows; a record list is never offered whole in a dropdown.
 *
 * Keyboard first (the ARIA combobox pattern): type, ↓ and ↑ move through the results (↓ in an empty box shows the
 * first page), Enter takes the highlighted or the only result, Escape puts the box back as it was.
 */
export function SearchPicker<T>({
  label,
  value,
  onChange,
  queryKey,
  search,
  itemKey,
  itemLabel,
  itemDetail,
  hint,
  error,
  clearable = false,
  disabled = false,
  required = false,
  inputRef,
  onBlur,
}: SearchPickerProps<T>) {
  const { t } = useTranslation();
  const id = useId();
  const chosenText = value === null ? '' : itemLabel(value);
  const [typed, setTyped] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const results = useQuery({
    queryKey: [...queryKey, 'pick', text, PAGE + 1],
    queryFn: ({ signal }) => search(text, PAGE + 1, signal),
    enabled: open,
    staleTime: 30_000,
  });
  // Results are shown and taken only for the words in the box now, never for an earlier word still on screen.
  const current = text === (typed ?? '').trim();
  const found = current ? (results.data ?? []) : [];
  const shown = found.slice(0, PAGE);
  const more = found.length > PAGE;
  const listId = `${id}-results`;
  const optionId = (index: number) => `${id}-option-${index}`;

  const close = () => {
    clearTimeout(timer.current);
    setOpen(false);
    setTyped(null);
    setText('');
    setActive(0);
  };
  const pick = (item: T) => {
    close();
    onChange(item);
  };
  // The results open once the typing pauses, for the words typed, never for a part of them.
  const type = (next: string) => {
    setTyped(next);
    setActive(0);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setText(next.trim());
      setOpen(true);
    }, TYPING_PAUSE_MS);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) {
        setOpen(true);
        if (typed === null) setTyped('');
      } else setActive((index) => Math.min(index + 1, Math.max(shown.length - 1, 0)));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((index) => Math.max(index - 1, 0));
    } else if (event.key === 'Enter' && open) {
      event.preventDefault();
      const item = shown[active];
      if (item) pick(item);
    } else if (event.key === 'Escape' && (open || typed !== null)) {
      event.preventDefault();
      close();
    }
  };

  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
  const expanded = open && shown.length > 0;
  return (
    <div className={`relative ${fieldStack}`}>
      <label htmlFor={id} className={fieldLabel}>
        {label}
      </label>
      <div className="flex items-center gap-1">
        <input
          id={id}
          ref={inputRef}
          type="text"
          role="combobox"
          className={`${control} min-w-0 flex-1`}
          autoComplete="off"
          aria-autocomplete="list"
          aria-expanded={expanded}
          aria-controls={listId}
          aria-activedescendant={expanded ? optionId(active) : undefined}
          aria-invalid={error ? true : undefined}
          aria-required={required || undefined}
          aria-describedby={described}
          placeholder={t('searchPicker.placeholder')}
          disabled={disabled}
          value={typed ?? chosenText}
          onChange={(event) => type(event.target.value)}
          onKeyDown={onKeyDown}
          onFocus={(event) => event.target.select()}
          onBlur={() => {
            close();
            onBlur?.();
          }}
        />
        {clearable && value !== null && !disabled && (
          <button
            type="button"
            className={`m-0 inline-flex min-h-control min-w-control shrink-0 cursor-pointer items-center justify-center rounded border border-border-strong bg-surface p-0 font-sans text-section text-text hover:bg-surface-subtle ${focusRing}`}
            aria-label={t('searchPicker.clear', { label })}
            onClick={() => {
              close();
              onChange(null);
            }}
          >
            ×
          </button>
        )}
      </div>
      {hint && (
        <p id={`${id}-hint`} className={fieldHint}>
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className={fieldError}>
          {error}
        </p>
      )}
      <div
        className="absolute top-full z-10 mt-1 max-h-80 min-w-full overflow-y-auto rounded border border-border bg-surface shadow-dialog"
        hidden={!open}
      >
        <ul id={listId} role="listbox" aria-label={label} className="m-0 list-none p-0 py-1" hidden={!expanded}>
          {expanded &&
            shown.map((item, index) => (
              <li
                key={itemKey(item)}
                id={optionId(index)}
                role="option"
                className="group cursor-pointer px-3 py-2 text-body text-text aria-selected:bg-focus aria-selected:text-on-primary"
                aria-selected={index === active}
                // Chosen before the box loses focus, which would close the list.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pick(item)}
              >
                {itemLabel(item)}
                {itemDetail && (
                  <>
                    {' '}
                    <span className="text-text-muted group-aria-selected:text-inherit">{itemDetail(item)}</span>
                  </>
                )}
              </li>
            ))}
        </ul>
        <p className="m-0 px-3 py-2 text-small text-text-muted empty:hidden" aria-live="polite">
          {results.isPending || !current
            ? t('common.loading')
            : shown.length === 0
              ? t('searchPicker.none')
              : more
                ? t('searchPicker.more')
                : null}
        </p>
      </div>
    </div>
  );
}
