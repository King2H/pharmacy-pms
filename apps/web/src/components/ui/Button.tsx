import type { LucideIcon } from 'lucide-react';
import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { Link } from 'react-router';
import { focusRing } from './styles.js';

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger';

const base = [
  'inline-flex min-h-control items-center justify-center gap-2 m-0 rounded border px-4 py-2',
  'font-sans text-body font-medium leading-none no-underline whitespace-nowrap cursor-pointer',
  'transition-colors motion-reduce:transition-none',
  'disabled:cursor-not-allowed disabled:opacity-55',
  'aria-pressed:border-primary aria-pressed:bg-primary-subtle aria-pressed:text-text',
  focusRing,
].join(' ');

const variants: Record<ButtonVariant, string> = {
  primary: 'border-primary bg-primary text-on-primary hover:border-primary-hover hover:bg-primary-hover',
  secondary: 'border-border-strong bg-surface text-text hover:bg-surface-subtle',
  quiet: 'border-transparent bg-transparent text-link hover:bg-surface-subtle',
  danger: 'border-danger bg-danger text-on-primary hover:border-danger-strong hover:bg-danger-strong',
};

function Content({ icon: Icon, children }: { icon?: LucideIcon; children: ReactNode }) {
  return (
    <>
      {Icon && <Icon aria-hidden="true" size={18} strokeWidth={2} />}
      <span>{children}</span>
    </>
  );
}

/** A native button. Text is required: an icon only decorates it. `type` defaults to "button", never "submit" by accident. */
export function Button({
  variant = 'secondary',
  icon,
  children,
  type = 'button',
  ref,
  ...button
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'style' | 'children'> & {
  variant?: ButtonVariant;
  icon?: LucideIcon;
  children: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button ref={ref} type={type} className={`${base} ${variants[variant]}`} {...button}>
      <Content icon={icon}>{children}</Content>
    </button>
  );
}

/** A link to another page of the app that looks like a button. */
export function ButtonLink({
  to,
  variant = 'secondary',
  icon,
  children,
}: {
  to: string;
  variant?: ButtonVariant;
  icon?: LucideIcon;
  children: ReactNode;
}) {
  return (
    <Link to={to} className={`${base} ${variants[variant]}`}>
      <Content icon={icon}>{children}</Content>
    </Link>
  );
}
