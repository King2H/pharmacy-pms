import { useId, type InputHTMLAttributes, type Ref } from 'react';
import { control, fieldError, fieldHint, fieldLabel, fieldStack, fileControl } from './ui/styles.js';

/** A labelled input with its hint and error, linked for screen readers. */
export function FormField({
  label,
  hint,
  error,
  ref,
  ...input
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'className' | 'style'> & {
  label: string;
  hint?: string;
  error?: string;
  ref?: Ref<HTMLInputElement>;
}) {
  const id = useId();
  const file = input.type === 'file';
  const described = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
  return (
    <div className={fieldStack}>
      <label htmlFor={id} className={fieldLabel}>
        {label}
      </label>
      <input
        id={id}
        ref={ref}
        className={file ? fileControl : control}
        aria-invalid={error ? true : undefined}
        aria-describedby={described}
        {...input}
      />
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
