import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { vi } from 'vitest';
import { Dialog } from './index.js';

// jsdom has no modal dialogs. These stand in for the browser's part: open, close, and the close event. Focus,
// the inert page and Escape are the browser's own, checked in the E2E journeys where a screen uses the dialog.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
    if (!this.open) return;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

function Harness({ onClose = () => {} }: { onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Switch user
      </button>
      <Dialog
        open={open}
        title="Switch user"
        onClose={() => {
          setOpen(false);
          onClose();
        }}
      >
        <label>
          PIN <input autoFocus />
        </label>
        <button type="button" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </Dialog>
    </>
  );
}

describe('Dialog', () => {
  it('opens as a modal dialog named by its title, with its content', async () => {
    render(<Harness />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Switch user' }));
    const dialog = screen.getByRole('dialog', { name: 'Switch user' });
    expect(dialog).toHaveAttribute('open');
    expect(screen.getByRole('textbox', { name: 'PIN' })).toBeInTheDocument();
  });

  it('closes from inside and gives focus back to the button that opened it', async () => {
    const closed = vi.fn();
    render(<Harness onClose={closed} />);
    const opener = screen.getByRole('button', { name: 'Switch user' });
    await userEvent.click(opener);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(opener).toHaveFocus();
    expect(closed).toHaveBeenCalledOnce();
  });

  it('closes when the browser closes it (Escape), telling the page', async () => {
    const closed = vi.fn();
    render(<Harness onClose={closed} />);
    await userEvent.click(screen.getByRole('button', { name: 'Switch user' }));
    screen.getByRole('dialog').closest('dialog')!.close();
    await vi.waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(closed).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Switch user' })).toHaveFocus();
  });

  it('starts empty each time it opens, so a half-typed PIN is not kept', async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole('button', { name: 'Switch user' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'PIN' }), '12');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await userEvent.click(screen.getByRole('button', { name: 'Switch user' }));
    expect(screen.getByRole('textbox', { name: 'PIN' })).toHaveValue('');
  });
});
