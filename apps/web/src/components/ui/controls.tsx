import type { InputHTMLAttributes, ReactNode, Ref, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react';
import { control, fileControl, focusRing } from './styles.js';

type NoStyle<T> = Omit<T, 'className' | 'style'>;

/**
 * The native controls, styled. They carry no label of their own: FormField and SelectField put the label above,
 * with the hint and error linked by aria-describedby.
 */
export function Input({
  ref,
  ...input
}: NoStyle<InputHTMLAttributes<HTMLInputElement>> & { ref?: Ref<HTMLInputElement> }) {
  const file = input.type === 'file';
  return <input ref={ref} className={file ? fileControl : control} {...input} />;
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

/**
 * A control with its label above it, for filters and short forms. The label wraps onto more lines in Amharic rather
 * than being cut. FormField adds a hint and an error to this.
 */
export function Field({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <label className="m-0 flex min-w-0 flex-col gap-1 text-small font-medium text-text">
      <span>{label}</span>
      {children}
    </label>
  );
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

/** One choice of a few, its label beside it: the Checkbox twin for radio groups (name them with a fieldset). */
export function Radio({
  label,
  ref,
  ...input
}: NoStyle<Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>> & { label: ReactNode; ref?: Ref<HTMLInputElement> }) {
  return (
    <label className="m-0 inline-flex min-h-control cursor-pointer items-center gap-2 text-body text-text">
      <input
        ref={ref}
        type="radio"
        className={`m-0 size-5 shrink-0 cursor-pointer p-0 accent-primary disabled:cursor-not-allowed ${focusRing}`}
        {...input}
      />
      <span>{label}</span>
    </label>
  );
}
