import type { InputHTMLAttributes, ReactNode, Ref, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { control, focusRing } from './styles.js';

type NoStyle<T> = Omit<T, 'className' | 'style'>;

/**
 * The native controls, styled. They carry no label of their own: FormField and SelectField put the label above,
 * with the hint and error linked by aria-describedby.
 */
export function Input({
  ref,
  ...input
}: NoStyle<InputHTMLAttributes<HTMLInputElement>> & { ref?: Ref<HTMLInputElement> }) {
  return <input ref={ref} className={control} {...input} />;
}

export function Select({
  ref,
  children,
  ...select
}: NoStyle<SelectHTMLAttributes<HTMLSelectElement>> & { ref?: Ref<HTMLSelectElement>; children: ReactNode }) {
  return (
    <select ref={ref} className={control} {...select}>
      {children}
    </select>
  );
}

export function Textarea({
  ref,
  ...textarea
}: NoStyle<TextareaHTMLAttributes<HTMLTextAreaElement>> & { ref?: Ref<HTMLTextAreaElement> }) {
  return <textarea ref={ref} className={`${control} min-h-24`} {...textarea} />;
}

/** A checkbox with its label beside it; the whole row is the target, at least 40 px high. */
export function Checkbox({
  label,
  ref,
  ...input
}: NoStyle<Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>> & { label: ReactNode; ref?: Ref<HTMLInputElement> }) {
  return (
    <label className="m-0 inline-flex min-h-control cursor-pointer items-center gap-2 text-body text-text">
      <input
        ref={ref}
        type="checkbox"
        className={`m-0 size-5 shrink-0 cursor-pointer p-0 accent-primary disabled:cursor-not-allowed ${focusRing}`}
        {...input}
      />
      <span>{label}</span>
    </label>
  );
}
