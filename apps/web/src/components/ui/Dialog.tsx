import { useEffect, useId, useRef, type ReactNode } from 'react';

/**
 * A modal dialog on the native <dialog> element: the browser makes the rest of the page inert, moves focus in,
 * closes on Escape and puts the dialog above everything. No script adds styles, so the CSP stays as it is
 * (ADR-0018). When it closes, focus goes back to the element that opened it.
 */
export function Dialog({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      opener.current = document.activeElement;
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);
  useEffect(
    () => () => {
      if (opener.current instanceof HTMLElement) opener.current.focus();
    },
    [],
  );
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={() => {
        if (opener.current instanceof HTMLElement) opener.current.focus();
        opener.current = null;
        onClose();
      }}
      className="w-[calc(100%-2rem)] max-w-lg rounded-lg border border-border bg-surface p-6 text-body text-text shadow-dialog backdrop:bg-black/40"
    >
      <h2 id={titleId} className="mt-0 mb-4 text-section font-semibold">
        {title}
      </h2>
      {open && children}
    </dialog>
  );
}
