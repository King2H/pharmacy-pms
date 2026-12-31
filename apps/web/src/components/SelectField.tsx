import { useId, type ReactNode, type Ref, type SelectHTMLAttributes } from 'react';
import { control, fieldError, fieldHint, fieldLabel, fieldStack } from './ui/styles.js';

/** A labelled select with its hint and error, linked for screen readers (the select twin of FormField). */
export function SelectField({
  label,
  hint,
  error,
  ref,
  children,
  ...select
}: Omit<SelectHTMLAttributes<HTMLSelectElement>, 'className' | 'style'> & {
  label: string;
  hint?: string;
  error?: string;
  ref?: Ref<HTMLSelectElement>;
  children: ReactNode;
}) {
  const id = useId();
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
  return (
    <div className={fieldStack}>
      <label htmlFor={id} className={fieldLabel}>
        {label}
      </label>
      <select
        id={id}
        ref={ref}
        className={control}
        aria-invalid={error ? true : undefined}
        aria-describedby={described}
        {...select}
      >
        {children}
      </select>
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
    </div>
  );
}
